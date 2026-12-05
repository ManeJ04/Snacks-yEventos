const conexion = require('../database/db');

// ==========================================
// SPRINT 5 - SUSTITUCIONES E INCIDENCIAS
// ==========================================

const CAUSAS = [
    'espacio_insuficiente',
    'sin_electricidad',
    'falla_equipo',
    'clima',
    'otra'
];

// ==========================================
// FUNCIONES AUXILIARES
// ==========================================

function acceso(req, res, roles = ['admin', 'cajero']) {
    if (!roles.includes(req.usuario?.rol)) {
        res.status(403).send(
            'No tienes permiso para esta operación.'
        );
        return false;
    }
    return true;
}

function idValido(valor) {
    const n = Number(valor);
    return Number.isSafeInteger(n) && n > 0;
}

function marcado(valor) {
    return valor === '1' ||
           valor === 'on' ||
           valor === true ||
           valor === 1;
}

function centavos(valor) {
    const partes =
        /^(\d{1,8})(?:\.(\d{1,2}))?$/
            .exec(String(valor ?? '').trim());

    if (!partes) return null;

    return (
        Number(partes[1]) * 100 +
        Number((partes[2] || '').padEnd(2, '0'))
    );
}

function pesos(cantidad) {
    return (cantidad / 100).toFixed(2);
}

function errorDatos(mensaje, status = 400) {
    const error = new Error(mensaje);
    error.status = status;
    return error;
}

function ruta(id) {
    return `/caja/brincolines/rentas/${id}/incidencias`;
}

function volver(res, id, mensaje, exito = false) {
    return res.redirect(
        `${ruta(id)}?${exito ? 'ok' : 'error'}=` +
        encodeURIComponent(mensaje)
    );
}

async function revertir(db) {
    if (!db) return;

    try {
        await db.rollback();
    } catch (error) {
        console.error('Rollback:', error);
    }
}

// Recuperar la renta y su ÚNICA ocupación actual.
// No modifica la reserva ni sus pagos.
async function consultarRenta(db, id, bloquear = false) {
    const [filas] = await db.query(`
        SELECT
            r.*,

            o.id AS ocupacion_id,
            o.estado AS estado_ocupacion,
            o.brincolin_id,

            b.codigo AS codigo_actual,
            b.nombre AS brincolin_actual,

            DATE_FORMAT(
                r.inicio, '%d/%m/%Y %H:%i'
            ) AS inicio_texto,

            DATE_FORMAT(
                r.fin, '%d/%m/%Y %H:%i'
            ) AS fin_texto,

            DATE_FORMAT(
                r.inicio, '%Y-%m-%d %H:%i:%s'
            ) AS inicio_sql,

            DATE_FORMAT(
                r.fin, '%Y-%m-%d %H:%i:%s'
            ) AS fin_sql

        FROM rentas_brincolines r

        INNER JOIN ocupaciones_brincolines o
            ON o.renta_domicilio_id = r.id

        INNER JOIN brincolines b
            ON b.id = o.brincolin_id

        WHERE r.id = ?

        ${bloquear ? 'FOR UPDATE' : ''}
    `, [id]);

    return filas[0] || null;
}

// Una unidad en uso permanece bloqueada aunque
// su horario haya terminado.
//
// Las unidades de salones en curso o finalizados
// siguen ocupadas hasta registrar su devolución.
async function tieneConflicto(
    db,
    brincolinId,
    inicio,
    fin
) {
    const [filas] = await db.query(`
        SELECT o.id

        FROM ocupaciones_brincolines o

        LEFT JOIN reservaciones_evento e
            ON e.id = o.reservacion_evento_id

        WHERE o.brincolin_id = ?

          AND o.estado IN (
              'reservado',
              'en_uso'
          )

          AND (
              o.estado = 'en_uso'

              OR e.estado IN (
                  'en_curso',
                  'finalizada'
              )

              OR (
                  o.inicio < ?
                  AND o.fin > ?
              )
          )

        LIMIT 1
    `, [
        brincolinId,
        fin,
        inicio
    ]);

    return filas.length > 0;
}

// La unidad sustituta debe cumplir los requisitos
// registrados originalmente para el domicilio.
function cabeEnDomicilio(renta, unidad) {
    const largo = Number(
        renta.espacio_disponible_largo_m
    );

    const ancho = Number(
        renta.espacio_disponible_ancho_m
    );

    const minimoLargo = Number(
        unidad.espacio_minimo_largo_m
    );

    const minimoAncho = Number(
        unidad.espacio_minimo_ancho_m
    );

    const medidas =
        (
            largo >= minimoLargo &&
            ancho >= minimoAncho
        ) ||
        (
            largo >= minimoAncho &&
            ancho >= minimoLargo
        );

    const electricidad =
        Number(unidad.requiere_electricidad) === 0 ||
        Number(renta.electricidad_confirmada) === 1;

    return medidas && electricidad;
}

async function sumarDevolucionesRenta(db, id) {
    const [filas] = await db.query(`
        SELECT
            COALESCE(SUM(monto), 0) AS total

        FROM pagos_rentas_brincolines

        WHERE renta_id = ?
          AND concepto = 'renta'
          AND movimiento = 'devolucion'
    `, [id]);

    return centavos(filas[0].total);
}

// ==========================================
// 1. MOSTRAR INCIDENCIAS DE UNA RENTA
// ==========================================

exports.getIncidencias = async (req, res) => {
    if (!acceso(req, res)) return;

    const id = Number(req.params.id);

    if (!idValido(id)) {
        return res.status(400).send(
            'ID de renta inválido.'
        );
    }

    try {
        const db = conexion.promise();

        const renta = await consultarRenta(db, id);

        if (!renta) {
            return res.status(404).send(
                'Renta no encontrada.'
            );
        }

        // Historial completo de sustituciones.
        const [historial] = await db.query(`
            SELECT
                s.*,

                a.codigo AS codigo_anterior,
                a.nombre AS nombre_anterior,

                n.codigo AS codigo_nuevo,
                n.nombre AS nombre_nuevo,

                DATE_FORMAT(
                    s.creado_en,
                    '%d/%m/%Y %H:%i'
                ) AS fecha_texto

            FROM sustituciones_brincolines s

            INNER JOIN brincolines a
                ON a.id = s.brincolin_anterior_id

            INNER JOIN brincolines n
                ON n.id = s.brincolin_nuevo_id

            WHERE s.renta_id = ?

            ORDER BY s.id DESC
        `, [id]);

        // Alternativas para sustituir.
        let candidatos = [];

        if (['reservada', 'en_uso'].includes(
            renta.estado
        )) {
            const [unidades] = await db.query(`
                SELECT *
                FROM brincolines

                WHERE activo = 1
                  AND estado_fisico = 'operativo'
                  AND id <> ?

                ORDER BY codigo
            `, [renta.brincolin_id]);

            for (const unidad of unidades) {
                const cumpleRequisitos =
                    cabeEnDomicilio(renta, unidad);

                const tieneReserva =
                    cumpleRequisitos
                        ? await tieneConflicto(
                            db,
                            unidad.id,
                            renta.inicio_sql,
                            renta.fin_sql
                        )
                        : true;

                if (cumpleRequisitos && !tieneReserva) {
                    candidatos.push(unidad);
                }
            }
        }

        // Revisar la instalación y resolución.
        const [revisiones] = await db.query(`
            SELECT *
            FROM revisiones_rentas_brincolines
            WHERE renta_id = ?
        `, [id]);

        const revision = revisiones[0] || null;

        // Cobros originales de renta y lo que ya
        // se ha devuelto de cada cobro.
        const [originales] = await db.query(`
            SELECT
                p.id,
                p.monto,
                p.metodo_pago,
                p.nombre_pagador,

                COALESCE((
                    SELECT SUM(d.monto)

                    FROM pagos_rentas_brincolines d

                    WHERE d.pago_origen_id = p.id
                      AND d.movimiento = 'devolucion'
                      AND d.concepto = 'renta'

                ), 0) AS devuelto

            FROM pagos_rentas_brincolines p

            WHERE p.renta_id = ?
              AND p.concepto = 'renta'
              AND p.movimiento = 'cobro'

            ORDER BY p.id ASC
        `, [id]);

        const pagosReembolsables = originales
            .map(p => ({
                ...p,

                saldo_centavos:
                    centavos(p.monto) -
                    centavos(p.devuelto)
            }))
            .filter(p => p.saldo_centavos > 0);

        const devuelto =
            await sumarDevolucionesRenta(db, id);

        const autorizado =
            revision?.reembolso_renta_autorizado_en
                ? centavos(
                    revision.reembolso_renta_autorizado
                )
                : null;

        const pendienteReembolso =
            autorizado === null
                ? 0
                : Math.max(0, autorizado - devuelto);

        res.set('Cache-Control', 'no-store');

        return res.render(
            'renta_brincolin_incidencias',
            {
                usuario: req.usuario,
                renta,
                historial,
                candidatos,
                revision,
                pagosReembolsables,
                devuelto,
                autorizado,
                pendienteReembolso,
                causas: CAUSAS,
                mensaje: req.query.ok || '',
                error: req.query.error || ''
            }
        );

    } catch (error) {
        console.error(
            'Error al consultar incidencias:',
            error
        );

        return res.status(500).send(
            'No se pudieron cargar las incidencias.'
        );
    }
};

// ==========================================
// 2. SUSTITUIR BRINCOLÍN AVERIADO
// SOLO ADMINISTRADOR
// ==========================================

exports.sustituir = async (req, res) => {
    if (!acceso(req, res, ['admin'])) return;

    const id = Number(req.params.id);

    const nuevoId = Number(
        req.body?.brincolin_nuevo_id
    );

    const motivo = String(
        req.body?.motivo || ''
    ).trim();

    if (!idValido(id) || !idValido(nuevoId)) {
        return res.status(400).send(
            'Identificador inválido.'
        );
    }

    if (!motivo || motivo.length > 500) {
        return volver(
            res,
            id,
            'Describe la avería que motiva la sustitución.'
        );
    }

    let db;

    try {
        db = await conexion.promise().getConnection();

        await db.beginTransaction();

        // Bloquear la renta para que no pueda
        // cambiar de estado durante la sustitución.
        const renta = await consultarRenta(
            db,
            id,
            true
        );

        if (
            !renta ||
            !['reservada', 'en_uso'].includes(
                renta.estado
            )
        ) {
            throw errorDatos(
                'La renta no está disponible para sustitución.'
            );
        }

        if (
            (
                renta.estado === 'reservada' &&
                renta.estado_ocupacion !== 'reservado'
            ) ||
            (
                renta.estado === 'en_uso' &&
                renta.estado_ocupacion !== 'en_uso'
            )
        ) {
            throw errorDatos(
                'El estado de la ocupación no coincide con la renta.'
            );
        }

        if (Number(renta.brincolin_id) === nuevoId) {
            throw errorDatos(
                'Selecciona una unidad diferente de la actual.'
            );
        }

        // No liberar una unidad que todavía está
        // físicamente fuera del establecimiento.
        if (
            renta.estado === 'en_uso' &&
            (
                !marcado(
                    req.body?.unidad_anterior_recuperada
                ) ||
                !marcado(
                    req.body?.unidad_nueva_entregada
                )
            )
        ) {
            throw errorDatos(
                'Confirma que recuperaste la unidad averiada ' +
                'y entregaste la sustituta.'
            );
        }

        // Bloqueo de ambas unidades en orden fijo.
        const ids = [
            Number(renta.brincolin_id),
            nuevoId
        ].sort((a, b) => a - b);

        const [unidades] = await db.query(`
            SELECT *
            FROM brincolines

            WHERE id IN (?, ?)

            ORDER BY id
            FOR UPDATE
        `, ids);

        const anterior = unidades.find(
            b => Number(b.id) ===
                 Number(renta.brincolin_id)
        );

        const nueva = unidades.find(
            b => Number(b.id) === nuevoId
        );

        if (
            !anterior ||
            !nueva ||
            Number(nueva.activo) !== 1 ||
            nueva.estado_fisico !== 'operativo'
        ) {
            throw errorDatos(
                'La unidad sustituta está inactiva ' +
                'o no se encuentra operativa.'
            );
        }

        if (!cabeEnDomicilio(renta, nueva)) {
            throw errorDatos(
                'La unidad sustituta no cumple las medidas ' +
                'o electricidad requeridas en el domicilio.'
            );
        }

        // Revalidar dentro de la transacción.
        if (await tieneConflicto(
            db,
            nuevoId,
            renta.inicio_sql,
            renta.fin_sql
        )) {
            throw errorDatos(
                'La unidad sustituta está ocupada ' +
                'en ese horario.',
                409
            );
        }

        // Actualizar únicamente la asignación
        // actual. La renta y sus pagos no cambian.
        const [resultado] = await db.query(`
            UPDATE ocupaciones_brincolines

            SET brincolin_id = ?

            WHERE id = ?
              AND brincolin_id = ?
              AND estado = ?
        `, [
            nuevoId,
            renta.ocupacion_id,
            renta.brincolin_id,
            renta.estado_ocupacion
        ]);

        if (resultado.affectedRows !== 1) {
            throw errorDatos(
                'La ocupación cambió de estado. ' +
                'Actualiza la pantalla.',
                409
            );
        }

        // Guardar el historial original.
        await db.query(`
            INSERT INTO sustituciones_brincolines
                (
                    renta_id,
                    ocupacion_id,
                    brincolin_anterior_id,
                    brincolin_nuevo_id,
                    estado_al_sustituir,
                    inicio,
                    fin,
                    motivo,
                    unidad_anterior_recuperada,
                    registrado_por
                )

            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `, [
            id,
            renta.ocupacion_id,
            renta.brincolin_id,
            nuevoId,
            renta.estado_ocupacion,
            renta.inicio_sql,
            renta.fin_sql,
            motivo,
            renta.estado === 'en_uso' ? 1 : 0,
            req.usuario.id
        ]);

        // El brincolín averiado sale de servicio.
        await db.query(`
            UPDATE brincolines

            SET estado_fisico = 'mantenimiento'

            WHERE id = ?
        `, [renta.brincolin_id]);

        // Avisar si esa unidad tenía también
        // otras asignaciones futuras o activas.
        const [afectadas] = await db.query(`
            SELECT COUNT(*) AS total

            FROM ocupaciones_brincolines

            WHERE brincolin_id = ?
              AND estado IN ('reservado', 'en_uso')
              AND (
                  fin > NOW()
                  OR estado = 'en_uso'
              )
        `, [renta.brincolin_id]);

        await db.commit();

        const aviso = Number(afectadas[0].total) > 0
            ? ` Hay ${afectadas[0].total} asignación(es) ` +
              'futuras o activas de la unidad averiada ' +
              'que deben revisarse.'
            : '';

        return volver(
            res,
            id,
            `Sustitución realizada. La nueva unidad es ` +
            `${nueva.codigo}; la anterior ${anterior.codigo} ` +
            `quedó en mantenimiento.${aviso}`,
            true
        );

    } catch (error) {
        await revertir(db);

        console.error(
            'Error al sustituir brincolín:',
            error
        );

        return volver(
            res,
            id,
            error.status
                ? error.message
                : 'No se pudo sustituir el brincolín.'
        );

    } finally {
        if (db) db.release();
    }
};

// ==========================================
// 3. AUTORIZAR REEMBOLSO POR INSTALACIÓN FALLIDA
// SOLO ADMINISTRADOR
// ==========================================

exports.autorizarReembolso = async (req, res) => {
    if (!acceso(req, res, ['admin'])) return;

    const id = Number(req.params.id);

    if (!idValido(id)) {
        return res.status(400).send('ID inválido.');
    }

    const monto = centavos(
        req.body?.monto_autorizado
    );

    const causa = String(
        req.body?.causa_no_instalacion || ''
    );

    const motivo = String(
        req.body?.motivo_reembolso_renta || ''
    ).trim();

    if (
        monto === null ||
        !CAUSAS.includes(causa) ||
        !motivo ||
        motivo.length > 500
    ) {
        return volver(
            res,
            id,
            'Verifica el importe, la causa ' +
            'y el motivo de la decisión.'
        );
    }

    let db;

    try {
        db = await conexion.promise().getConnection();

        await db.beginTransaction();

        const renta = await consultarRenta(
            db,
            id,
            true
        );

        if (
            !renta ||
            renta.estado !== 'finalizada'
        ) {
            throw errorDatos(
                'El reembolso se autoriza después ' +
                'de recibir la unidad.'
            );
        }

        const [revisiones] = await db.query(`
            SELECT *
            FROM revisiones_rentas_brincolines

            WHERE renta_id = ?

            FOR UPDATE
        `, [id]);

        const revision = revisiones[0];

        if (
            !revision ||
            Number(revision.instalado_correctamente) !== 0
        ) {
            throw errorDatos(
                'Solo se autoriza este reembolso para ' +
                'una instalación fallida documentada.'
            );
        }

        if (revision.reembolso_renta_autorizado_en) {
            throw errorDatos(
                'Ya existe una resolución económica ' +
                'para esta instalación.'
            );
        }

        const precio = centavos(
            renta.precio_acordado
        );

        const [cobros] = await db.query(`
            SELECT
                COALESCE(SUM(monto), 0) AS total

            FROM pagos_rentas_brincolines

            WHERE renta_id = ?
              AND concepto = 'renta'
              AND movimiento = 'cobro'
        `, [id]);

        const recibido = centavos(
            cobros[0].total
        );

        if (
            monto > precio ||
            monto > recibido
        ) {
            throw errorDatos(
                'El reembolso no puede superar la renta ' +
                'contratada ni el importe cobrado.'
            );
        }

        // Guardar la decisión, incluso cuando sea $0.
        const [resultado] = await db.query(`
            UPDATE revisiones_rentas_brincolines

            SET
                causa_no_instalacion = ?,
                reembolso_renta_autorizado = ?,
                motivo_reembolso_renta = ?,
                reembolso_renta_autorizado_por = ?,
                reembolso_renta_autorizado_en = NOW()

            WHERE renta_id = ?
              AND reembolso_renta_autorizado_en IS NULL
        `, [
            causa,
            pesos(monto),
            motivo,
            req.usuario.id,
            id
        ]);

        if (resultado.affectedRows !== 1) {
            throw errorDatos(
                'La resolución ya fue registrada ' +
                'por otra sesión.',
                409
            );
        }

        await db.commit();

        return volver(
            res,
            id,
            `Resolución guardada: reembolso autorizado ` +
            `$${pesos(monto)}. El dinero aún no se ha ` +
            'registrado como devuelto.',
            true
        );

    } catch (error) {
        await revertir(db);

        console.error(
            'Error autorizando reembolso:',
            error
        );

        return volver(
            res,
            id,
            error.status
                ? error.message
                : 'No se pudo autorizar el reembolso.'
        );

    } finally {
        if (db) db.release();
    }
};

// ==========================================
// 4. REGISTRAR REEMBOLSO YA EFECTUADO
// SOLO ADMINISTRADOR
// ==========================================

exports.registrarReembolso = async (req, res) => {
    if (!acceso(req, res, ['admin'])) return;

    const id = Number(req.params.id);

    const pagoOrigenId = Number(
        req.body?.pago_origen_id
    );

    const monto = centavos(
        req.body?.monto
    );

    if (!idValido(id)) {
        return res.status(400).send('ID inválido.');
    }

    if (
        !idValido(pagoOrigenId) ||
        monto === null ||
        monto <= 0 ||
        !marcado(req.body?.devolucion_realizada)
    ) {
        return volver(
            res,
            id,
            'Selecciona el pago original, indica el monto ' +
            'y confirma la devolución realizada.'
        );
    }

    let db;

    try {
        db = await conexion.promise().getConnection();

        await db.beginTransaction();

        const renta = await consultarRenta(
            db,
            id,
            true
        );

        if (
            !renta ||
            renta.estado !== 'finalizada'
        ) {
            throw errorDatos(
                'La renta debe estar finalizada.'
            );
        }

        const [revisiones] = await db.query(`
            SELECT *
            FROM revisiones_rentas_brincolines

            WHERE renta_id = ?

            FOR UPDATE
        `, [id]);

        const revision = revisiones[0];

        if (
            !revision ||
            Number(revision.instalado_correctamente) !== 0 ||
            !revision.reembolso_renta_autorizado_en
        ) {
            throw errorDatos(
                'Primero debe autorizarse el reembolso ' +
                'por instalación fallida.'
            );
        }

        // Solo se pueden devolver cobros originales
        // de renta pertenecientes a esta reservación.
        const [cobros] = await db.query(`
            SELECT *
            FROM pagos_rentas_brincolines

            WHERE id = ?
              AND renta_id = ?
              AND movimiento = 'cobro'
              AND concepto = 'renta'

            FOR UPDATE
        `, [
            pagoOrigenId,
            id
        ]);

        if (!cobros.length) {
            throw errorDatos(
                'No existe el cobro original de esa renta.'
            );
        }

        const origen = cobros[0];

        const [devoluciones] = await db.query(`
            SELECT
                pago_origen_id,
                monto

            FROM pagos_rentas_brincolines

            WHERE renta_id = ?
              AND concepto = 'renta'
              AND movimiento = 'devolucion'
        `, [id]);

        const reembolsado = devoluciones.reduce(
            (suma, p) => suma + centavos(p.monto),
            0
        );

        const reembolsadoOrigen = devoluciones
            .filter(
                p => Number(p.pago_origen_id) ===
                     pagoOrigenId
            )
            .reduce(
                (suma, p) =>
                    suma + centavos(p.monto),
                0
            );

        const autorizado = centavos(
            revision.reembolso_renta_autorizado
        );

        const maximo = Math.min(
            autorizado - reembolsado,

            centavos(origen.monto) -
            reembolsadoOrigen
        );

        if (
            maximo <= 0 ||
            monto > maximo
        ) {
            throw errorDatos(
                'El reembolso supera lo autorizado. ' +
                `Máximo: $${pesos(Math.max(0, maximo))}.`
            );
        }

        // Se conserva el método y pagador originales.
        await db.query(`
            INSERT INTO pagos_rentas_brincolines
                (
                    renta_id,
                    movimiento,
                    concepto,
                    metodo_pago,
                    monto,
                    nombre_pagador,
                    pago_origen_id,
                    registrado_por
                )

            VALUES (
                ?,
                'devolucion',
                'renta',
                ?,
                ?,
                ?,
                ?,
                ?
            )
        `, [
            id,
            origen.metodo_pago,
            pesos(monto),
            origen.nombre_pagador,
            origen.id,
            req.usuario.id
        ]);

        await db.commit();

        return volver(
            res,
            id,
            `Reembolso de $${pesos(monto)} registrado ` +
            `contra el pago #${origen.id}.`,
            true
        );

    } catch (error) {
        await revertir(db);

        console.error(
            'Error registrando reembolso:',
            error
        );

        return volver(
            res,
            id,
            error.status
                ? error.message
                : 'No se pudo registrar el reembolso.'
        );

    } finally {
        if (db) db.release();
    }
};