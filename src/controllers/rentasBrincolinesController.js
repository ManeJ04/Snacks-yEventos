const conexion = require('../database/db');

// ============================================
// SPRINT 5 - RENTAS Y ASIGNACIONES
// ============================================

function permitido(req, res, roles = ['admin', 'cajero']) {
    if (!roles.includes(req.usuario?.rol)) {
        res.status(403).send('No tienes permiso para esta operación.');
        return false;
    }
    return true;
}

function idValido(valor) {
    const n = Number(valor);
    return Number.isSafeInteger(n) && n > 0;
}

function marcado(valor) {
    return valor === '1' || valor === 'on' ||
           valor === true || valor === 1;
}

function errorDatos(mensaje, status = 400) {
    const e = new Error(mensaje);
    e.status = status;
    return e;
}

function numeroPositivo(valor) {
    const s = String(valor ?? '').trim();
    if (!/^\d{1,4}(\.\d{1,2})?$/.test(s)) return null;
    const n = Number(s);
    return Number.isFinite(n) && n > 0 ? n : null;
}

function fechaLocal(valor) {
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/
        .exec(String(valor || ''));

    if (!m) return null;

    const [y, mo, d, h, mi] = m.slice(1).map(Number);
    const f = new Date(Date.UTC(y, mo - 1, d, h, mi));

    if (
        f.getUTCFullYear() !== y ||
        f.getUTCMonth() + 1 !== mo ||
        f.getUTCDate() !== d ||
        f.getUTCHours() !== h ||
        f.getUTCMinutes() !== mi
    ) {
        return null;
    }

    return `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:00`;
}

function listaIds(valor) {
    const lista = valor === undefined
        ? []
        : Array.isArray(valor) ? valor : [valor];

    const ids = lista.map(Number);

    if (
        ids.some(id => !idValido(id)) ||
        new Set(ids).size !== ids.length
    ) {
        return null;
    }

    return ids.sort((a, b) => a - b);
}

function ir(res, ruta, mensaje, correcto = false) {
    return res.redirect(
        `${ruta}?${correcto ? 'ok' : 'error'}=` +
        encodeURIComponent(mensaje)
    );
}

function rutaAsignaciones(id) {
    return `/admin/brincolines/asignaciones?evento=${id}`;
}

// Verifica un conflicto de horario sobre una unidad.
//
// Una unidad "en_uso" nunca se considera libre hasta
// que exista una devolución física registrada.
//
// Los salones en curso o finalizados también bloquean
// la unidad hasta que se registre su liberación.
async function ocupado(db, brincolinId, inicio, fin, ignorarSalon = null) {
    const [filas] = await db.query(`
        SELECT o.id
        FROM ocupaciones_brincolines o

        LEFT JOIN reservaciones_evento e
            ON e.id = o.reservacion_evento_id

        WHERE o.brincolin_id = ?
          AND o.estado IN ('reservado', 'en_uso')

          AND (
              o.estado = 'en_uso'
              OR e.estado IN ('en_curso', 'finalizada')
              OR (
                  o.inicio < ?
                  AND o.fin > ?
              )
          )

          AND (
              ? IS NULL
              OR o.reservacion_evento_id IS NULL
              OR o.reservacion_evento_id <> ?
          )

        LIMIT 1
    `, [
        brincolinId,
        fin,
        inicio,
        ignorarSalon,
        ignorarSalon
    ]);

    return filas.length > 0;
}

// ============================================
// 1. PANTALLA DE RENTAS
// ============================================

exports.getRentas = async (req, res) => {
    if (!permitido(req, res)) return;

    try {
        const [rentas] = await conexion.promise().query(`
            SELECT
                r.id,
                r.cliente_nombre,
                r.cliente_telefono,
                r.domicilio,
                r.referencias,
                r.estado,
                r.precio_acordado,
                r.deposito_acordado,
                r.observaciones,
                r.fecha_entrega,
                r.fecha_devolucion,

                b.codigo,
                b.nombre AS brincolin_nombre,
                b.requiere_electricidad,

                o.estado AS estado_ocupacion,

                DATE_FORMAT(
                    r.inicio, '%d/%m/%Y %H:%i'
                ) AS inicio_texto,

                DATE_FORMAT(
                    r.fin, '%d/%m/%Y %H:%i'
                ) AS fin_texto

            FROM rentas_brincolines r

            INNER JOIN ocupaciones_brincolines o
                ON o.renta_domicilio_id = r.id

            INNER JOIN brincolines b
                ON b.id = o.brincolin_id

            ORDER BY r.id DESC
            LIMIT 100
        `);

        const [brincolines] = await conexion.promise().query(`
            SELECT id, codigo, nombre
            FROM brincolines
            WHERE activo = 1
              AND estado_fisico = 'operativo'
            ORDER BY codigo
        `);

        return res.render('caja_brincolines', {
            usuario: req.usuario,
            rentas,
            brincolines,
            mensaje: req.query.ok || '',
            error: req.query.error || ''
        });

    } catch (error) {
        console.error('Error consultando rentas:', error);
        return res.status(500).send(
            'No se pudo cargar el módulo de brincolines.'
        );
    }
};

// ============================================
// 2. DISPONIBILIDAD POR FECHA Y HORA
// ============================================

exports.getDisponibilidad = async (req, res) => {
    if (!permitido(req, res)) return;

    const inicio = fechaLocal(req.query.inicio);
    const fin = fechaLocal(req.query.fin);

    if (!inicio || !fin || fin <= inicio) {
        return res.status(400).json({
            ok: false,
            error: 'Selecciona un rango de fechas y horas válido.'
        });
    }

    try {
        const db = conexion.promise();

        const [brincolines] = await db.query(`
            SELECT *
            FROM brincolines
            WHERE activo = 1
              AND estado_fisico = 'operativo'
            ORDER BY codigo
        `);

        const disponibles = [];

        for (const b of brincolines) {
            if (!await ocupado(db, b.id, inicio, fin)) {
                disponibles.push(b);
            }
        }

        res.set('Cache-Control', 'no-store');

        return res.json({
            ok: true,
            disponibles
        });

    } catch (error) {
        console.error('Error de disponibilidad:', error);

        return res.status(500).json({
            ok: false,
            error: 'No se pudo consultar la disponibilidad.'
        });
    }
};

// ============================================
// 3. REGISTRAR RENTA A DOMICILIO
// ============================================

exports.crearRenta = async (req, res) => {
    if (!permitido(req, res)) return;

    const ruta = '/caja/brincolines';
    let connection;

    try {
        const brincolinId = Number(req.body.brincolin_id);
        const inicio = fechaLocal(req.body.inicio);
        const fin = fechaLocal(req.body.fin);

        const cliente = String(
            req.body.cliente_nombre || ''
        ).trim();

        const telefono = String(
            req.body.cliente_telefono || ''
        ).trim();

        const domicilio = String(
            req.body.domicilio || ''
        ).trim();

        const referencias = String(
            req.body.referencias || ''
        ).trim();

        const observaciones = String(
            req.body.observaciones || ''
        ).trim();

        const largo = numeroPositivo(
            req.body.espacio_disponible_largo_m
        );

        const ancho = numeroPositivo(
            req.body.espacio_disponible_ancho_m
        );

        if (!idValido(brincolinId)) {
            throw errorDatos('Selecciona un brincolín.');
        }

        if (!inicio || !fin || fin <= inicio) {
            throw errorDatos('El horario de renta no es válido.');
        }

        if (
            !cliente || cliente.length > 120 ||
            !/^[0-9+()\s-]{7,25}$/.test(telefono) ||
            !domicilio || domicilio.length > 350 ||
            referencias.length > 500 ||
            observaciones.length > 2000
        ) {
            throw errorDatos(
                'Revisa el nombre, teléfono, domicilio y observaciones.'
            );
        }

        if (largo === null || ancho === null) {
            throw errorDatos(
                'Debes registrar las medidas disponibles en el domicilio.'
            );
        }

        if (
            !marcado(req.body.espacio_confirmado) ||
            !marcado(req.body.condiciones_aceptadas)
        ) {
            throw errorDatos(
                'Confirma el espacio y la aceptación de condiciones.'
            );
        }

        connection = await conexion.promise().getConnection();
        await connection.beginTransaction();

        // Bloqueo exclusivo de la unidad física:
        // dos cajeros no pueden reservarla al mismo tiempo.
        const [unidades] = await connection.query(`
            SELECT *
            FROM brincolines
            WHERE id = ?
              AND activo = 1
              AND estado_fisico = 'operativo'
            FOR UPDATE
        `, [brincolinId]);

        if (!unidades.length) {
            throw errorDatos(
                'El brincolín no existe o no está operativo.'
            );
        }

        const b = unidades[0];

        const [reloj] = await connection.query(`
            SELECT (? > NOW()) AS horario_futuro
        `, [inicio]);

        if (Number(reloj[0].horario_futuro) !== 1) {
            throw errorDatos(
                'La fecha de inicio debe ser posterior a la hora actual.'
            );
        }

        // Admitir que el inflable pueda girarse
        // físicamente al instalarse.
        const espacioCorrecto =
            (
                largo >= Number(b.espacio_minimo_largo_m) &&
                ancho >= Number(b.espacio_minimo_ancho_m)
            ) ||
            (
                ancho >= Number(b.espacio_minimo_largo_m) &&
                largo >= Number(b.espacio_minimo_ancho_m)
            );

        if (!espacioCorrecto) {
            throw errorDatos(
                'El espacio declarado no cumple las medidas mínimas ' +
                `de este brincolín: ` +
                `${b.espacio_minimo_largo_m} × ` +
                `${b.espacio_minimo_ancho_m} metros.`
            );
        }

        const luzConfirmada = marcado(
            req.body.electricidad_confirmada
        );

        if (
            Number(b.requiere_electricidad) === 1 &&
            !luzConfirmada
        ) {
            throw errorDatos(
                'El cliente debe confirmar una conexión eléctrica.'
            );
        }

        // Segunda validación, dentro de la transacción.
        if (await ocupado(
            connection,
            brincolinId,
            inicio,
            fin
        )) {
            throw errorDatos(
                'Ese brincolín ya está apartado para el horario seleccionado.'
            );
        }

        const [resultado] = await connection.query(`
            INSERT INTO rentas_brincolines
                (
                    cliente_nombre,
                    cliente_telefono,
                    domicilio,
                    referencias,
                    inicio,
                    fin,
                    espacio_disponible_largo_m,
                    espacio_disponible_ancho_m,
                    espacio_confirmado,
                    electricidad_confirmada,
                    condiciones_aceptadas,
                    precio_acordado,
                    deposito_acordado,
                    estado,
                    observaciones,
                    registrado_por
                )

            VALUES (
                ?, ?, ?, ?, ?, ?, ?, ?,
                1, ?, 1, ?, ?, 'reservada', ?, ?
            )
        `, [
            cliente,
            telefono,
            domicilio,
            referencias || null,
            inicio,
            fin,
            largo,
            ancho,
            luzConfirmada ? 1 : 0,
            b.precio_renta,
            b.deposito_garantia,
            observaciones || null,
            req.usuario.id
        ]);

        // Se ocupa la unidad exacta, no una cantidad genérica.
        await connection.query(`
            INSERT INTO ocupaciones_brincolines
                (
                    brincolin_id,
                    renta_domicilio_id,
                    inicio,
                    fin,
                    estado
                )
            VALUES (?, ?, ?, ?, 'reservado')
        `, [
            brincolinId,
            resultado.insertId,
            inicio,
            fin
        ]);

        await connection.commit();

        return ir(
            res,
            ruta,
            `Renta #${resultado.insertId} registrada. ` +
            `Se reservó la unidad ${b.codigo}.`,
            true
        );

    } catch (error) {
        if (connection) {
            try {
                await connection.rollback();
            } catch (e) {
                console.error(e);
            }
        }

        console.error('Error registrando renta:', error);

        return ir(
            res,
            ruta,
            error.status
                ? error.message
                : 'No se pudo registrar la renta.'
        );

    } finally {
        if (connection) connection.release();
    }
};

// ============================================
// 4. ENTREGAR BRINCOLÍN
// ============================================

exports.entregarRenta = async (req, res) => {
    if (!permitido(req, res)) return;

    const id = Number(req.params.id);
    if (!idValido(id)) {
        return res.status(400).send('ID de renta inválido.');
    }

    let connection;

    try {
        connection = await conexion.promise().getConnection();
        await connection.beginTransaction();

        const [rentas] = await connection.query(`
            SELECT id, estado
            FROM rentas_brincolines
            WHERE id = ?
            FOR UPDATE
        `, [id]);

        if (!rentas.length || rentas[0].estado !== 'reservada') {
            throw errorDatos(
                'La renta ya fue entregada, cancelada o no existe.'
            );
        }

        const [resultado] = await connection.query(`
            UPDATE ocupaciones_brincolines
            SET estado = 'en_uso',
                entregado_en = NOW()
            WHERE renta_domicilio_id = ?
              AND estado = 'reservado'
        `, [id]);

        if (resultado.affectedRows !== 1) {
            throw errorDatos(
                'La ocupación cambió de estado. Actualiza la pantalla.',
                409
            );
        }

        await connection.query(`
            UPDATE rentas_brincolines
            SET estado = 'en_uso',
                fecha_entrega = NOW()
            WHERE id = ?
        `, [id]);

        await connection.commit();

        return ir(
            res,
            '/caja/brincolines',
            `Renta #${id} marcada como entregada. ` +
            'La unidad permanecerá bloqueada hasta su devolución.',
            true
        );

    } catch (error) {
        if (connection) {
            try { await connection.rollback(); } catch (e) {
                console.error(e);
            }
        }

        console.error('Error entregando brincolín:', error);

        return ir(
            res,
            '/caja/brincolines',
            error.status ? error.message : 'No se pudo registrar la entrega.'
        );

    } finally {
        if (connection) connection.release();
    }
};

// ============================================
// 5. RECIBIR Y LIBERAR BRINCOLÍN
// ============================================

exports.devolverRenta = async (req, res) => {
    if (!permitido(req, res)) return;

    const id = Number(req.params.id);
    if (!idValido(id)) {
        return res.status(400).send('ID de renta inválido.');
    }

    if (!marcado(req.body?.devolucion_verificada)) {
        return ir(
            res,
            '/caja/brincolines',
            'Confirma que el brincolín ya regresó físicamente.'
        );
    }

    const danado = marcado(req.body.danos_detectados);
    const observacion = String(
        req.body.observaciones_devolucion || ''
    ).trim();

    if (observacion.length > 1000 || (danado && !observacion)) {
        return ir(
            res,
            '/caja/brincolines',
            'Describe los daños encontrados o revisa las observaciones.'
        );
    }

    let connection;

    try {
        connection = await conexion.promise().getConnection();
        await connection.beginTransaction();

        const [rentas] = await connection.query(`
            SELECT id, estado
            FROM rentas_brincolines
            WHERE id = ?
            FOR UPDATE
        `, [id]);

        if (!rentas.length || rentas[0].estado !== 'en_uso') {
            throw errorDatos(
                'Esta renta no se encuentra en uso.'
            );
        }

        const [ocupaciones] = await connection.query(`
            SELECT brincolin_id
            FROM ocupaciones_brincolines
            WHERE renta_domicilio_id = ?
              AND estado = 'en_uso'
            FOR UPDATE
        `, [id]);

        if (ocupaciones.length !== 1) {
            throw errorDatos(
                'No se encontró una ocupación activa para liberar.'
            );
        }

        const brincolinId = ocupaciones[0].brincolin_id;

        const nota = (
            '[Devolución: ' +
            (danado ? 'CON DAÑOS' : 'sin daños') +
            '] ' + observacion
        ).trim();

        await connection.query(`
            UPDATE rentas_brincolines
            SET
                estado = 'finalizada',
                fecha_devolucion = NOW(),
                observaciones = CONCAT_WS(
                    CHAR(10),
                    NULLIF(observaciones, ''),
                    ?
                )
            WHERE id = ?
        `, [nota, id]);

        await connection.query(`
            UPDATE ocupaciones_brincolines
            SET
                estado = 'liberado',
                liberado_en = NOW()
            WHERE renta_domicilio_id = ?
              AND estado = 'en_uso'
        `, [id]);

        // Si hay daños, NO puede volver a rentarse
        // hasta que Administración lo repare.
        if (danado) {
            await connection.query(`
                UPDATE brincolines
                SET estado_fisico = 'mantenimiento'
                WHERE id = ?
            `, [brincolinId]);
        }

        await connection.commit();

        return ir(
            res,
            '/caja/brincolines',
            danado
                ? `Renta #${id} finalizada. El brincolín quedó en mantenimiento.`
                : `Renta #${id} finalizada y unidad liberada.`,
            true
        );

    } catch (error) {
        if (connection) {
            try { await connection.rollback(); } catch (e) {
                console.error(e);
            }
        }

        console.error('Error al devolver brincolín:', error);

        return ir(
            res,
            '/caja/brincolines',
            error.status ? error.message : 'No se pudo registrar la devolución.'
        );

    } finally {
        if (connection) connection.release();
    }
};

// ============================================
// 6. CANCELAR RENTA ANTES DE ENTREGA
// ============================================

exports.cancelarRenta = async (req, res) => {
    if (!permitido(req, res, ['admin'])) return;

    const id = Number(req.params.id);
    if (!idValido(id)) {
        return res.status(400).send('ID de renta inválido.');
    }

    let connection;

    try {
        connection = await conexion.promise().getConnection();
        await connection.beginTransaction();

        const [rentas] = await connection.query(`
            SELECT id, estado
            FROM rentas_brincolines
            WHERE id = ?
            FOR UPDATE
        `, [id]);

        if (!rentas.length || rentas[0].estado !== 'reservada') {
            throw errorDatos(
                'Solo se pueden cancelar rentas todavía no entregadas.'
            );
        }

        await connection.query(`
            UPDATE rentas_brincolines
            SET estado = 'cancelada'
            WHERE id = ?
        `, [id]);

        const [resultado] = await connection.query(`
            UPDATE ocupaciones_brincolines
            SET estado = 'cancelado',
                liberado_en = NOW()
            WHERE renta_domicilio_id = ?
              AND estado = 'reservado'
        `, [id]);

        if (resultado.affectedRows !== 1) {
            throw errorDatos('La ocupación ya cambió de estado.', 409);
        }

        await connection.commit();

        return ir(
            res,
            '/caja/brincolines',
            `Renta #${id} cancelada. La unidad volvió a estar disponible.`,
            true
        );

    } catch (error) {
        if (connection) {
            try { await connection.rollback(); } catch (e) {
                console.error(e);
            }
        }

        console.error('Error cancelando renta:', error);

        return ir(
            res,
            '/caja/brincolines',
            error.status ? error.message : 'No se pudo cancelar la renta.'
        );

    } finally {
        if (connection) connection.release();
    }
};

// ============================================
// 7. LISTADO Y ASIGNACIÓN A SALONES
// ============================================

exports.getAsignaciones = async (req, res) => {
    if (!permitido(req, res, ['admin'])) return;

    try {
        const db = conexion.promise();

        const [eventos] = await db.query(`
            SELECT
                r.id,
                r.cliente_nombre,
                r.estado,
                r.inicio,
                r.fin,
                s.nombre AS salon_nombre,
                s.brincolines_incluidos AS requeridos,

                DATE_FORMAT(
                    r.inicio, '%d/%m/%Y %H:%i'
                ) AS inicio_texto,

                (
                    SELECT COUNT(*)
                    FROM ocupaciones_brincolines o
                    WHERE o.reservacion_evento_id = r.id
                      AND o.estado IN ('reservado', 'en_uso')
                ) AS asignados

            FROM reservaciones_evento r

            INNER JOIN salones_evento s
                ON s.id = r.salon_id

            ORDER BY r.inicio DESC, r.id DESC
            LIMIT 100
        `);

        const eventoId = Number(req.query.evento || 0);
        let evento = null;
        let asignados = [];
        let candidatos = [];

        if (idValido(eventoId)) {
            evento = eventos.find(
                item => Number(item.id) === eventoId
            ) || null;

            // Permite consultar también una reserva
            // que no esté en las primeras 100.
            if (!evento) {
                const [extra] = await db.query(`
                    SELECT
                        r.id,
                        r.cliente_nombre,
                        r.estado,
                        r.inicio,
                        r.fin,
                        s.nombre AS salon_nombre,
                        s.brincolines_incluidos AS requeridos,

                        DATE_FORMAT(
                            r.inicio, '%d/%m/%Y %H:%i'
                        ) AS inicio_texto,

                        (
                            SELECT COUNT(*)
                            FROM ocupaciones_brincolines o
                            WHERE o.reservacion_evento_id = r.id
                              AND o.estado IN ('reservado', 'en_uso')
                        ) AS asignados

                    FROM reservaciones_evento r
                    INNER JOIN salones_evento s
                        ON s.id = r.salon_id
                    WHERE r.id = ?
                `, [eventoId]);

                evento = extra[0] || null;
            }

            if (evento) {
                const [filas] = await db.query(`
                    SELECT
                        b.id,
                        b.codigo,
                        b.nombre,
                        o.estado
                    FROM ocupaciones_brincolines o
                    INNER JOIN brincolines b
                        ON b.id = o.brincolin_id
                    WHERE o.reservacion_evento_id = ?
                      AND o.estado IN ('reservado', 'en_uso')
                    ORDER BY b.codigo
                `, [eventoId]);

                asignados = filas;

                const [inventario] = await db.query(`
                    SELECT *
                    FROM brincolines
                    WHERE activo = 1
                      AND estado_fisico = 'operativo'
                    ORDER BY codigo
                `);

                const inicio = new Date(evento.inicio);
                const fin = new Date(evento.fin);

                // Evitar conversiones de zona horaria:
                // obtener las fechas formateadas desde MySQL.
                const [horario] = await db.query(`
                    SELECT
                        DATE_FORMAT(inicio, '%Y-%m-%d %H:%i:%s') AS inicio,
                        DATE_FORMAT(fin, '%Y-%m-%d %H:%i:%s') AS fin
                    FROM reservaciones_evento
                    WHERE id = ?
                `, [eventoId]);

                if (horario.length) {
                    for (const b of inventario) {
                        candidatos.push({
                            ...b,
                            disponible: !await ocupado(
                                db,
                                b.id,
                                horario[0].inicio,
                                horario[0].fin,
                                eventoId
                            )
                        });
                    }
                }
            }
        }

        res.set('Cache-Control', 'no-store');

        return res.render('admin_asignaciones_brincolines', {
            usuario: req.usuario,
            eventos,
            evento,
            asignados,
            candidatos,
            mensaje: req.query.ok || '',
            error: req.query.error || ''
        });

    } catch (error) {
        console.error('Error consultando asignaciones:', error);

        return res.status(500).send(
            'No se pudieron consultar las asignaciones.'
        );
    }
};

// ============================================
// 8. ASIGNAR UNIDADES FÍSICAS A UN SALÓN
// ============================================

exports.asignarSalon = async (req, res) => {
    if (!permitido(req, res, ['admin'])) return;

    const id = Number(req.params.id);
    const ids = listaIds(req.body?.brincolines_ids);

    if (!idValido(id) || ids === null) {
        return res.status(400).send('Datos de asignación inválidos.');
    }

    let connection;

    try {
        connection = await conexion.promise().getConnection();
        await connection.beginTransaction();

        const [reservas] = await connection.query(`
            SELECT
                r.id,
                r.estado,
                DATE_FORMAT(
                    r.inicio, '%Y-%m-%d %H:%i:%s'
                ) AS inicio,
                DATE_FORMAT(
                    r.fin, '%Y-%m-%d %H:%i:%s'
                ) AS fin,
                s.brincolines_incluidos AS requeridos,
                (r.fin > NOW()) AS vigente

            FROM reservaciones_evento r

            INNER JOIN salones_evento s
                ON s.id = r.salon_id

            WHERE r.id = ?
            FOR UPDATE
        `, [id]);

        if (!reservas.length) {
            throw errorDatos('Reservación de salón no encontrada.');
        }

        const reserva = reservas[0];

        if (
            !['pendiente', 'confirmada'].includes(reserva.estado) ||
            Number(reserva.vigente) !== 1
        ) {
            throw errorDatos(
                'Solo puedes asignar brincolines antes de abrir el salón.'
            );
        }

        if (ids.length !== Number(reserva.requeridos)) {
            throw errorDatos(
                `Este salón necesita exactamente ` +
                `${reserva.requeridos} brincolín(es).`
            );
        }

        // Incluimos unidades anteriormente asignadas
        // para mantener un orden estable de bloqueos.
        const [anteriores] = await connection.query(`
            SELECT brincolin_id, estado
            FROM ocupaciones_brincolines
            WHERE reservacion_evento_id = ?
              AND estado IN ('reservado', 'en_uso')
        `, [id]);

        if (anteriores.some(a => a.estado === 'en_uso')) {
            throw errorDatos(
                'No puedes modificar unidades que ya están en uso.'
            );
        }

        const bloquearIds = [
            ...new Set([
                ...ids,
                ...anteriores.map(a => Number(a.brincolin_id))
            ])
        ].sort((a, b) => a - b);

        if (bloquearIds.length) {
            const marcadores = bloquearIds.map(() => '?').join(',');

            await connection.query(`
                SELECT id
                FROM brincolines
                WHERE id IN (${marcadores})
                ORDER BY id
                FOR UPDATE
            `, bloquearIds);
        }

        for (const brincolinId of ids) {
            const [unidades] = await connection.query(`
                SELECT id
                FROM brincolines
                WHERE id = ?
                  AND activo = 1
                  AND estado_fisico = 'operativo'
            `, [brincolinId]);

            if (!unidades.length) {
                throw errorDatos(
                    'Una unidad está desactivada o en mantenimiento.'
                );
            }

            if (await ocupado(
                connection,
                brincolinId,
                reserva.inicio,
                reserva.fin,
                id
            )) {
                throw errorDatos(
                    'Uno de los brincolines seleccionados ya está ' +
                    'ocupado en ese horario.'
                );
            }
        }

        // Es seguro sustituir estas asignaciones
        // porque el salón aún no se ha abierto.
        await connection.query(`
            DELETE FROM ocupaciones_brincolines
            WHERE reservacion_evento_id = ?
              AND estado = 'reservado'
        `, [id]);

        for (const brincolinId of ids) {
            await connection.query(`
                INSERT INTO ocupaciones_brincolines
                    (
                        brincolin_id,
                        reservacion_evento_id,
                        inicio,
                        fin,
                        estado
                    )
                VALUES (?, ?, ?, ?, 'reservado')
            `, [
                brincolinId,
                id,
                reserva.inicio,
                reserva.fin
            ]);
        }

        await connection.commit();

        return ir(
            res,
            '/admin/brincolines/asignaciones',
            `Asignación del evento #${id} guardada correctamente.`,
            true
        );

    } catch (error) {
        if (connection) {
            try { await connection.rollback(); } catch (e) {
                console.error(e);
            }
        }

        console.error('Error asignando brincolines:', error);

        return ir(
            res,
            rutaAsignaciones(id),
            error.status ? error.message : 'No se pudo guardar la asignación.'
        );

    } finally {
        if (connection) connection.release();
    }
};

// ============================================
// 9. COMPROBAR ASIGNACIÓN ANTES DE ABRIR SALÓN
// ============================================

exports.validarAsignacionSalon = async (req, res, next) => {
    const id = Number(req.params.id);

    if (!idValido(id)) {
        return res.status(400).send('ID inválido.');
    }

    try {
        const [filas] = await conexion.promise().query(`
            SELECT
                r.estado,
                s.brincolines_incluidos AS requeridos,

                (
                    SELECT COUNT(*)
                    FROM ocupaciones_brincolines o
                    INNER JOIN brincolines b
                        ON b.id = o.brincolin_id

                    WHERE o.reservacion_evento_id = r.id
                      AND o.estado = 'reservado'
                      AND b.activo = 1
                      AND b.estado_fisico = 'operativo'
                ) AS asignados

            FROM reservaciones_evento r

            INNER JOIN salones_evento s
                ON s.id = r.salon_id

            WHERE r.id = ?
        `, [id]);

        if (!filas.length || filas[0].estado !== 'confirmada') {
            return next();
        }

        if (
            Number(filas[0].asignados) !==
            Number(filas[0].requeridos)
        ) {
            return ir(
                res,
                `/eventos/${id}/control`,
                'Antes de abrir el salón, Administración debe ' +
                'asignar todos los brincolines físicos incluidos.'
            );
        }

        return next();

    } catch (error) {
        console.error('Error verificando asignación:', error);

        return res.status(500).send(
            'No se pudo comprobar la asignación de brincolines.'
        );
    }
};

// ============================================
// 10. LIBERAR BRINCOLINES DE UN SALÓN
// ============================================

exports.liberarSalon = async (req, res) => {
    if (!permitido(req, res, ['admin'])) return;

    const id = Number(req.params.id);
    const danados = listaIds(req.body?.mantenimiento_ids);

    if (!idValido(id) || danados === null) {
        return res.status(400).send('Datos inválidos.');
    }

    if (!marcado(req.body?.devolucion_verificada)) {
        return ir(
            res,
            rutaAsignaciones(id),
            'Confirma la devolución física de los brincolines.'
        );
    }

    let connection;

    try {
        connection = await conexion.promise().getConnection();
        await connection.beginTransaction();

        const [reservas] = await connection.query(`
            SELECT id, estado
            FROM reservaciones_evento
            WHERE id = ?
            FOR UPDATE
        `, [id]);

        if (!reservas.length) {
            throw errorDatos('Evento no encontrado.');
        }

        if (!['finalizada', 'cancelada'].includes(
            reservas[0].estado
        )) {
            throw errorDatos(
                'Primero debe finalizarse o cancelarse el evento.'
            );
        }

        const [ocupaciones] = await connection.query(`
            SELECT id, brincolin_id
            FROM ocupaciones_brincolines
            WHERE reservacion_evento_id = ?
              AND estado IN ('reservado', 'en_uso')
            FOR UPDATE
        `, [id]);

        if (!ocupaciones.length) {
            throw errorDatos(
                'No existen unidades pendientes de liberar.'
            );
        }

        const idsAsignados = new Set(
            ocupaciones.map(o => Number(o.brincolin_id))
        );

        if (danados.some(item => !idsAsignados.has(item))) {
            throw errorDatos(
                'Una unidad dañada no pertenece al evento.'
            );
        }

        const siguienteEstado =
            reservas[0].estado === 'cancelada'
                ? 'cancelado'
                : 'liberado';

        await connection.query(`
            UPDATE ocupaciones_brincolines
            SET estado = ?,
                liberado_en = NOW()
            WHERE reservacion_evento_id = ?
              AND estado IN ('reservado', 'en_uso')
        `, [siguienteEstado, id]);

        for (const brincolinId of danados) {
            await connection.query(`
                UPDATE brincolines
                SET estado_fisico = 'mantenimiento'
                WHERE id = ?
            `, [brincolinId]);
        }

        await connection.commit();

        return ir(
            res,
            '/admin/brincolines/asignaciones',
            `Unidades del evento #${id} liberadas correctamente.`,
            true
        );

    } catch (error) {
        if (connection) {
            try { await connection.rollback(); } catch (e) {
                console.error(e);
            }
        }

        console.error('Error liberando salón:', error);

        return ir(
            res,
            rutaAsignaciones(id),
            error.status ? error.message : 'No se pudieron liberar las unidades.'
        );

    } finally {
        if (connection) connection.release();
    }
};