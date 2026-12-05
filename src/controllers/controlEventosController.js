
const conexion = require('../database/db');

const METODOS = ['efectivo', 'tarjeta', 'transferencia'];

// ==========================================
// FUNCIONES AUXILIARES
// ==========================================

function tieneAcceso(req, res) {
    if (!['admin', 'cajero'].includes(req.usuario?.rol)) {
        res.status(403).send('Acceso denegado.');
        return false;
    }

    return true;
}

function esAdmin(req, res) {
    if (req.usuario?.rol !== 'admin') {
        res.status(403).send(
            'Esta operación es exclusiva del administrador.'
        );
        return false;
    }

    return true;
}

function idValido(valor) {
    const id = Number(valor);
    return Number.isSafeInteger(id) && id > 0;
}

function aCentavos(valor) {
    const texto = String(valor ?? '').trim();
    const partes = /^(\d{1,8})(?:\.(\d{1,2}))?$/.exec(texto);

    if (!partes) return null;

    return (
        Number(partes[1]) * 100 +
        Number((partes[2] || '').padEnd(2, '0'))
    );
}

function aPesos(centavos) {
    return (centavos / 100).toFixed(2);
}

function crearError(mensaje, status = 400) {
    const error = new Error(mensaje);
    error.status = status;
    return error;
}

function rutaControl(id) {
    return `/eventos/${id}/control`;
}

function regresar(res, id, mensaje, correcto = false) {
    const parametro = correcto ? 'ok' : 'error';

    return res.redirect(
        `${rutaControl(id)}?${parametro}=` +
        encodeURIComponent(mensaje)
    );
}

function normalizarNombre(nombre) {
    return String(nombre || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim()
        .replace(/\s+/g, ' ')
        .toLowerCase();
}

function marcado(valor) {
    return valor === '1' ||
           valor === 1 ||
           valor === true ||
           valor === 'on';
}

async function obtenerTotales(db, reservacionId) {
    const [movimientos] = await db.query(`
        SELECT
            concepto,
            movimiento,
            monto
        FROM pagos_evento
        WHERE reservacion_id = ?
    `, [reservacionId]);

    const totales = {
        renta: 0,
        alimentos: 0,
        garantia: 0,
        multa: 0
    };

    for (const pago of movimientos) {
        if (!(pago.concepto in totales)) continue;

        const monto = aCentavos(pago.monto);

        if (monto === null) {
            throw new Error(
                'Hay un movimiento con un importe inválido.'
            );
        }

        totales[pago.concepto] +=
            pago.movimiento === 'devolucion'
                ? -monto
                : monto;
    }

    return totales;
}

// ==========================================
// 1. MOSTRAR CONTROL DEL EVENTO
// ==========================================

exports.getControlEvento = async (req, res) => {
    if (!tieneAcceso(req, res)) return;

    const id = Number(req.params.id);

    if (!idValido(id)) {
        return res.status(400).send(
            'ID de reservación inválido.'
        );
    }

    try {
        const db = conexion.promise();

        const [reservaciones] = await db.query(`
            SELECT
                r.*,
                s.nombre AS salon_nombre,
                s.capacidad_maxima,
                p.nombre AS paquete_nombre,
                p.con_alimentos,

                DATE_FORMAT(
                    r.inicio, '%d/%m/%Y %H:%i'
                ) AS inicio_texto,

                DATE_FORMAT(
                    r.fin, '%d/%m/%Y %H:%i'
                ) AS fin_texto,

                DATE_FORMAT(
                    r.responsable_verificado_en,
                    '%d/%m/%Y %H:%i'
                ) AS verificado_texto,

                CASE
                    WHEN NOW() >= r.inicio
                     AND NOW() < r.fin
                    THEN 1 ELSE 0
                END AS dentro_horario,

                CASE
                    WHEN NOW() >= r.fin
                    THEN 1 ELSE 0
                END AS horario_terminado

            FROM reservaciones_evento r

            INNER JOIN salones_evento s
                ON s.id = r.salon_id

            INNER JOIN paquetes_evento p
                ON p.id = r.paquete_id

            WHERE r.id = ?
        `, [id]);

        if (reservaciones.length === 0) {
            return res.status(404).send(
                'Reservación no encontrada.'
            );
        }

        const reserva = reservaciones[0];

        const [depositos] = await db.query(`
            SELECT *
            FROM depositos_evento
            WHERE reservacion_id = ?
        `, [id]);

        const deposito = depositos[0] || null;

        const [inspecciones] = await db.query(`
            SELECT
                i.*,

                DATE_FORMAT(
                    i.revisado_en, '%d/%m/%Y %H:%i'
                ) AS revisado_texto

            FROM inspecciones_evento i

            WHERE i.reservacion_id = ?
        `, [id]);

        const inspeccion = inspecciones[0] || null;

        const [pagosGarantia] = await db.query(`
            SELECT
                id,
                monto,
                metodo_pago,
                nombre_pagador

            FROM pagos_evento

            WHERE reservacion_id = ?
              AND concepto = 'garantia'
              AND movimiento = 'cobro'

            ORDER BY id ASC
        `, [id]);

        const [historial] = await db.query(`
            SELECT
                id,
                movimiento,
                concepto,
                monto,
                metodo_pago,
                nombre_pagador,
                pago_origen_id,

                DATE_FORMAT(
                    fecha_movimiento, '%d/%m/%Y %H:%i'
                ) AS fecha_texto

            FROM pagos_evento

            WHERE reservacion_id = ?
              AND concepto IN ('garantia', 'multa')

            ORDER BY id DESC
        `, [id]);

        const totales = await obtenerTotales(db, id);

        const montoGarantia = deposito
            ? aCentavos(deposito.monto_requerido)
            : 0;

        const cargoAdicional = deposito
            ? aCentavos(deposito.cargo_adicional)
            : 0;

        const pendienteMulta = Math.max(
            0,
            cargoAdicional - totales.multa
        );

        const garantiaResuelta = deposito
            ? ['devuelto', 'retenido', 'parcial'].includes(
                deposito.estado
            )
            : false;

        const puedeFinalizar =
            req.usuario.rol === 'admin' &&
            reserva.estado === 'en_curso' &&
            Number(reserva.horario_terminado) === 1 &&
            Boolean(inspeccion) &&
            garantiaResuelta &&
            pendienteMulta === 0;

        res.set('Cache-Control', 'no-store');

        return res.render('evento_control', {
            usuario: req.usuario,
            reserva,
            deposito,
            inspeccion,
            pagosGarantia,
            historial,
            totales,
            montoGarantia,
            cargoAdicional,
            pendienteMulta,
            garantiaResuelta,
            puedeFinalizar,
            mensaje: req.query.ok || '',
            error: req.query.error || ''
        });

    } catch (error) {
        console.error(
            'Error al consultar control del evento:',
            error
        );

        return res.status(500).send(
            'No se pudo consultar el evento.'
        );
    }
};

// ==========================================
// 2. ABRIR EVENTO
// ADMINISTRADOR O CAJERO
// ==========================================

exports.iniciarEvento = async (req, res) => {
    if (!tieneAcceso(req, res)) return;

    const id = Number(req.params.id);

    if (!idValido(id)) {
        return res.status(400).send(
            'ID de reservación inválido.'
        );
    }

    const nombreConfirmado = String(
        req.body.responsable_confirmado || ''
    ).trim();

    if (
        !marcado(req.body.adulto_presente) ||
        !marcado(req.body.identidad_verificada) ||
        !nombreConfirmado
    ) {
        return regresar(
            res,
            id,
            'Debes verificar la presencia e identidad ' +
            'del adulto responsable.'
        );
    }

    let connection;

    try {
        connection =
            await conexion.promise().getConnection();

        await connection.beginTransaction();

        const [reservaciones] = await connection.query(`
            SELECT
                id,
                estado,
                responsable_nombre

            FROM reservaciones_evento

            WHERE id = ?

            FOR UPDATE
        `, [id]);

        if (!reservaciones.length) {
            throw crearError(
                'Reservación no encontrada.',
                404
            );
        }

        const reserva = reservaciones[0];

        if (reserva.estado !== 'confirmada') {
            throw crearError(
                'Solo se pueden abrir eventos confirmados.'
            );
        }

        if (
            normalizarNombre(nombreConfirmado) !==
            normalizarNombre(reserva.responsable_nombre)
        ) {
            throw crearError(
                'El nombre verificado no coincide ' +
                'con el adulto responsable registrado.'
            );
        }

        // La fecha y hora se comprueban con MySQL.
        // No confiamos en el reloj del navegador.
        const [resultado] = await connection.query(`
            UPDATE reservaciones_evento

            SET
                estado = 'en_curso',
                responsable_presente = 1,
                responsable_verificado_en = NOW(),
                responsable_verificado_por = ?

            WHERE id = ?
              AND estado = 'confirmada'
              AND NOW() >= inicio
              AND NOW() < fin
        `, [
            req.usuario.id,
            id
        ]);

        if (resultado.affectedRows !== 1) {
            throw crearError(
                'No se puede abrir el salón: el evento ' +
                'todavía no comienza o su horario ya terminó.',
                409
            );
        }

        await connection.commit();

        return regresar(
            res,
            id,
            'Adulto responsable verificado. ' +
            'El salón está abierto y el evento en curso.',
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

        console.error(
            'Error al abrir evento:',
            error
        );

        return regresar(
            res,
            id,
            error.status
                ? error.message
                : 'No se pudo iniciar el evento.'
        );

    } finally {
        if (connection) connection.release();
    }
};

// ==========================================
// 3. REGISTRAR INSPECCIÓN FINAL
// SOLO ADMINISTRADOR
// ==========================================

exports.guardarInspeccion = async (req, res) => {
    if (!esAdmin(req, res)) return;

    const id = Number(req.params.id);

    if (!idValido(id)) {
        return res.status(400).send(
            'ID de reservación inválido.'
        );
    }

    const revision = {
        basura_fuera_area: marcado(
            req.body.basura_fuera_area
        ) ? 1 : 0,

        comida_tirada: marcado(
            req.body.comida_tirada
        ) ? 1 : 0,

        danos_mobiliario: marcado(
            req.body.danos_mobiliario
        ) ? 1 : 0,

        danos_brincolin: marcado(
            req.body.danos_brincolin
        ) ? 1 : 0
    };

    const observaciones = String(
        req.body.observaciones || ''
    ).trim();

    const hayIncidencias = Object.values(revision)
        .some(valor => valor === 1);

    if (observaciones.length > 2000) {
        return regresar(
            res,
            id,
            'Las observaciones son demasiado largas.'
        );
    }

    if (hayIncidencias && !observaciones) {
        return regresar(
            res,
            id,
            'Describe los problemas encontrados ' +
            'durante la inspección.'
        );
    }

    let connection;

    try {
        connection =
            await conexion.promise().getConnection();

        await connection.beginTransaction();

        const [reservaciones] = await connection.query(`
            SELECT
                id,
                estado,
                CASE
                    WHEN NOW() >= fin
                    THEN 1 ELSE 0
                END AS horario_terminado

            FROM reservaciones_evento

            WHERE id = ?

            FOR UPDATE
        `, [id]);

        if (!reservaciones.length) {
            throw crearError(
                'Reservación no encontrada.',
                404
            );
        }

        const reserva = reservaciones[0];

        if (
            reserva.estado !== 'en_curso' ||
            Number(reserva.horario_terminado) !== 1
        ) {
            throw crearError(
                'La inspección final solo se permite ' +
                'cuando terminó el horario del evento.'
            );
        }

        const [depositos] = await connection.query(`
            SELECT estado
            FROM depositos_evento
            WHERE reservacion_id = ?
            FOR UPDATE
        `, [id]);

        if (!depositos.length) {
            throw crearError(
                'No existe el depósito del evento.'
            );
        }

        if (depositos[0].estado !== 'recibido') {
            throw crearError(
                'La inspección ya fue resuelta junto ' +
                'con la garantía, o el depósito no está recibido.'
            );
        }

        // La tabla tiene reservacion_id UNIQUE.
        // Se permite corregir la inspección mientras
        // la garantía todavía no se resuelva.
        await connection.query(`
            INSERT INTO inspecciones_evento
                (
                    reservacion_id,
                    basura_fuera_area,
                    comida_tirada,
                    danos_mobiliario,
                    danos_brincolin,
                    observaciones,
                    revisado_por,
                    revisado_en
                )

            VALUES (?, ?, ?, ?, ?, ?, ?, NOW())

            ON DUPLICATE KEY UPDATE
                basura_fuera_area =
                    VALUES(basura_fuera_area),

                comida_tirada =
                    VALUES(comida_tirada),

                danos_mobiliario =
                    VALUES(danos_mobiliario),

                danos_brincolin =
                    VALUES(danos_brincolin),

                observaciones =
                    VALUES(observaciones),

                revisado_por =
                    VALUES(revisado_por),

                revisado_en = NOW()
        `, [
            id,
            revision.basura_fuera_area,
            revision.comida_tirada,
            revision.danos_mobiliario,
            revision.danos_brincolin,
            observaciones || null,
            req.usuario.id
        ]);

        await connection.commit();

        return regresar(
            res,
            id,
            'Inspección guardada correctamente. ' +
            'Ahora puedes resolver la garantía.',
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

        console.error(
            'Error al guardar inspección:',
            error
        );

        return regresar(
            res,
            id,
            error.status
                ? error.message
                : 'No se pudo guardar la inspección.'
        );

    } finally {
        if (connection) connection.release();
    }
};

// ==========================================
// 4. RESOLVER GARANTÍA
// DEVOLUCIÓN TOTAL, PARCIAL O RETENCIÓN
// SOLO ADMINISTRADOR
// ==========================================

exports.resolverGarantia = async (req, res) => {
    if (!esAdmin(req, res)) return;

    const id = Number(req.params.id);

    if (!idValido(id)) {
        return res.status(400).send(
            'ID de reservación inválido.'
        );
    }

    const retenido = aCentavos(
        req.body.monto_retenido
    );

    const cargo = aCentavos(
        req.body.cargo_adicional
    );

    const motivo = String(
        req.body.motivo_retencion || ''
    ).trim();

    if (
        retenido === null ||
        cargo === null ||
        motivo.length > 500
    ) {
        return regresar(
            res,
            id,
            'Verifica los montos y el motivo de la resolución.'
        );
    }

    let connection;

    try {
        connection =
            await conexion.promise().getConnection();

        await connection.beginTransaction();

        const [reservaciones] = await connection.query(`
            SELECT id, estado
            FROM reservaciones_evento
            WHERE id = ?
            FOR UPDATE
        `, [id]);

        if (!reservaciones.length) {
            throw crearError(
                'Reservación no encontrada.',
                404
            );
        }

        if (reservaciones[0].estado !== 'en_curso') {
            throw crearError(
                'Solo se puede resolver la garantía ' +
                'de un evento en curso.'
            );
        }

        const [depositos] = await connection.query(`
            SELECT
                id,
                monto_requerido,
                estado

            FROM depositos_evento

            WHERE reservacion_id = ?

            FOR UPDATE
        `, [id]);

        if (!depositos.length) {
            throw crearError(
                'No existe el depósito de garantía.'
            );
        }

        const deposito = depositos[0];

        if (deposito.estado !== 'recibido') {
            throw crearError(
                'La garantía ya fue resuelta ' +
                'o todavía no ha sido recibida.'
            );
        }

        const requerido = aCentavos(
            deposito.monto_requerido
        );

        if (
            requerido === null ||
            requerido <= 0 ||
            retenido > requerido
        ) {
            throw crearError(
                'La retención no puede ser mayor ' +
                'que el depósito recibido.'
            );
        }

        const [inspecciones] = await connection.query(`
            SELECT *
            FROM inspecciones_evento
            WHERE reservacion_id = ?
            FOR UPDATE
        `, [id]);

        if (!inspecciones.length) {
            throw crearError(
                'Primero registra la inspección final.'
            );
        }

        const inspeccion = inspecciones[0];

        const hayIncidencias = [
            'basura_fuera_area',
            'comida_tirada',
            'danos_mobiliario',
            'danos_brincolin'
        ].some(campo =>
            Number(inspeccion[campo]) === 1
        );

        // No se debe penalizar por limpieza normal
        // ni retener dinero sin incidencias.
        if (
            (retenido > 0 || cargo > 0) &&
            !hayIncidencias
        ) {
            throw crearError(
                'No puedes retener garantía ni cobrar ' +
                'daños si la inspección no reporta incidencias.'
            );
        }

        if (
            (retenido > 0 || cargo > 0) &&
            !motivo
        ) {
            throw crearError(
                'Debes explicar el motivo ' +
                'de la retención o cargo.'
            );
        }

        // Recuperar cada cobro original de garantía.
        const [pagosOriginales] = await connection.query(`
            SELECT
                id,
                monto,
                metodo_pago,
                nombre_pagador

            FROM pagos_evento

            WHERE reservacion_id = ?
              AND concepto = 'garantia'
              AND movimiento = 'cobro'

            ORDER BY id ASC

            FOR UPDATE
        `, [id]);

        const totalCobrado = pagosOriginales.reduce(
            (suma, pago) =>
                suma + aCentavos(pago.monto),
            0
        );

        if (totalCobrado !== requerido) {
            throw crearError(
                'Los cobros originales de garantía ' +
                'no coinciden con el importe requerido.'
            );
        }

        const [devolucionesAnteriores] =
            await connection.query(`
                SELECT id
                FROM pagos_evento

                WHERE reservacion_id = ?
                  AND concepto = 'garantia'
                  AND movimiento = 'devolucion'

                LIMIT 1
                FOR UPDATE
            `, [id]);

        if (devolucionesAnteriores.length > 0) {
            throw crearError(
                'Ya existen devoluciones registradas ' +
                'para esta garantía.'
            );
        }

        // El depósito se divide en:
        // parte retenida + parte devuelta.
        let porDevolver = requerido - retenido;

        // El programa registra las devoluciones
        // únicamente después de que el administrador
        // confirma haberlas efectuado realmente.
        if (
            porDevolver > 0 &&
            !marcado(req.body.devoluciones_realizadas)
        ) {
            throw crearError(
                'Confirma que ya realizaste la devolución ' +
                'por el mismo método y a la misma persona ' +
                'de cada pago original.'
            );
        }

        // Repartir el monto devuelto entre los cobros
        // originales, en el orden en que se recibieron.
        // Se conserva método, pagador e ID de origen.
        for (const pago of pagosOriginales) {
            if (porDevolver <= 0) break;

            const original = aCentavos(pago.monto);

            const devolver = Math.min(
                porDevolver,
                original
            );

            if (devolver <= 0) continue;

            await connection.query(`
                INSERT INTO pagos_evento
                    (
                        reservacion_id,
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
                    'garantia',
                    ?,
                    ?,
                    ?,
                    ?,
                    ?
                )
            `, [
                id,
                pago.metodo_pago,
                aPesos(devolver),
                pago.nombre_pagador,
                pago.id,
                req.usuario.id
            ]);

            porDevolver -= devolver;
        }

        if (porDevolver !== 0) {
            throw new Error(
                'No se pudo distribuir correctamente ' +
                'el importe de la devolución.'
            );
        }

        let estadoDeposito;

        if (retenido === 0) {
            estadoDeposito = 'devuelto';

        } else if (retenido === requerido) {
            estadoDeposito = 'retenido';

        } else {
            estadoDeposito = 'parcial';
        }

        await connection.query(`
            UPDATE depositos_evento

            SET
                estado = ?,
                monto_retenido = ?,
                cargo_adicional = ?,
                motivo_retencion = ?,
                fecha_revision = NOW()

            WHERE reservacion_id = ?
        `, [
            estadoDeposito,
            aPesos(retenido),
            aPesos(cargo),
            motivo || null,
            id
        ]);

        await connection.commit();

        return regresar(
            res,
            id,
            'Garantía resuelta y movimientos registrados. ' +
            (
                cargo > 0
                    ? 'Queda pendiente cobrar el cargo adicional.'
                    : 'El evento ya puede pasar a finalización.'
            ),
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

        console.error(
            'Error al resolver garantía:',
            error
        );

        return regresar(
            res,
            id,
            error.status
                ? error.message
                : 'No se pudo resolver la garantía.'
        );

    } finally {
        if (connection) connection.release();
    }
};

// ==========================================
// 5. COBRAR MULTA APROBADA
// ADMINISTRADOR O CAJERO
// ==========================================

exports.registrarMulta = async (req, res) => {
    if (!tieneAcceso(req, res)) return;

    const id = Number(req.params.id);

    if (!idValido(id)) {
        return res.status(400).send(
            'ID de reservación inválido.'
        );
    }

    const monto = aCentavos(req.body.monto);
    const metodo = String(req.body.metodo_pago || '');

    const pagador = String(
        req.body.nombre_pagador || ''
    ).trim();

    if (
        monto === null ||
        monto <= 0 ||
        !METODOS.includes(metodo) ||
        !pagador ||
        pagador.length > 120
    ) {
        return regresar(
            res,
            id,
            'Verifica el monto, método de pago y pagador.'
        );
    }

    let connection;

    try {
        connection =
            await conexion.promise().getConnection();

        await connection.beginTransaction();

        const [reservaciones] = await connection.query(`
            SELECT id, estado
            FROM reservaciones_evento
            WHERE id = ?
            FOR UPDATE
        `, [id]);

        if (!reservaciones.length) {
            throw crearError(
                'Reservación no encontrada.',
                404
            );
        }

        if (reservaciones[0].estado !== 'en_curso') {
            throw crearError(
                'No se pueden registrar cargos adicionales ' +
                'en este estado del evento.'
            );
        }

        const [depositos] = await connection.query(`
            SELECT
                estado,
                cargo_adicional

            FROM depositos_evento

            WHERE reservacion_id = ?
            FOR UPDATE
        `, [id]);

        if (!depositos.length) {
            throw crearError(
                'Depósito no encontrado.'
            );
        }

        const deposito = depositos[0];

        if (
            !['devuelto', 'retenido', 'parcial'].includes(
                deposito.estado
            )
        ) {
            throw crearError(
                'Primero debe resolverse la garantía.'
            );
        }

        const autorizado = aCentavos(
            deposito.cargo_adicional
        );

        const totales =
            await obtenerTotales(connection, id);

        const pendiente =
            autorizado - totales.multa;

        if (
            pendiente <= 0 ||
            monto > pendiente
        ) {
            throw crearError(
                'El pago supera el cargo pendiente. ' +
                `Saldo: $${aPesos(Math.max(0, pendiente))}.`
            );
        }

        await connection.query(`
            INSERT INTO pagos_evento
                (
                    reservacion_id,
                    movimiento,
                    concepto,
                    metodo_pago,
                    monto,
                    nombre_pagador,
                    registrado_por
                )

            VALUES (
                ?,
                'cobro',
                'multa',
                ?,
                ?,
                ?,
                ?
            )
        `, [
            id,
            metodo,
            aPesos(monto),
            pagador,
            req.usuario.id
        ]);

        await connection.commit();

        return regresar(
            res,
            id,
            `Cargo adicional de $${aPesos(monto)} registrado.`,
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

        console.error(
            'Error al cobrar cargo adicional:',
            error
        );

        return regresar(
            res,
            id,
            error.status
                ? error.message
                : 'No se pudo registrar el cargo.'
        );

    } finally {
        if (connection) connection.release();
    }
};

// ==========================================
// 6. FINALIZAR EVENTO
// SOLO ADMINISTRADOR
// ==========================================

exports.finalizarEvento = async (req, res) => {
    if (!esAdmin(req, res)) return;

    const id = Number(req.params.id);

    if (!idValido(id)) {
        return res.status(400).send(
            'ID de reservación inválido.'
        );
    }

    let connection;

    try {
        connection =
            await conexion.promise().getConnection();

        await connection.beginTransaction();

        const [reservaciones] = await connection.query(`
            SELECT
                id,
                estado,

                CASE
                    WHEN NOW() >= fin
                    THEN 1 ELSE 0
                END AS horario_terminado

            FROM reservaciones_evento

            WHERE id = ?

            FOR UPDATE
        `, [id]);

        if (!reservaciones.length) {
            throw crearError(
                'Reservación no encontrada.',
                404
            );
        }

        if (
            reservaciones[0].estado !== 'en_curso' ||
            Number(
                reservaciones[0].horario_terminado
            ) !== 1
        ) {
            throw crearError(
                'El evento debe estar en curso ' +
                'y su horario debe haber terminado.'
            );
        }

        const [inspecciones] = await connection.query(`
            SELECT id
            FROM inspecciones_evento
            WHERE reservacion_id = ?
        `, [id]);

        if (!inspecciones.length) {
            throw crearError(
                'Primero registra la inspección final.'
            );
        }

        const [depositos] = await connection.query(`
            SELECT
                estado,
                cargo_adicional

            FROM depositos_evento

            WHERE reservacion_id = ?
            FOR UPDATE
        `, [id]);

        if (!depositos.length) {
            throw crearError(
                'No existe el depósito del evento.'
            );
        }

        const deposito = depositos[0];

        if (
            !['devuelto', 'retenido', 'parcial'].includes(
                deposito.estado
            )
        ) {
            throw crearError(
                'Primero resuelve la devolución ' +
                'o retención de la garantía.'
            );
        }

        const cargo =
            aCentavos(deposito.cargo_adicional);

        const totales =
            await obtenerTotales(connection, id);

        if (totales.multa !== cargo) {
            const faltante = Math.max(
                0,
                cargo - totales.multa
            );

            throw crearError(
                'Falta liquidar el cargo adicional de ' +
                `$${aPesos(faltante)}.`
            );
        }

        const [resultado] = await connection.query(`
            UPDATE reservaciones_evento

            SET estado = 'finalizada'

            WHERE id = ?
              AND estado = 'en_curso'
        `, [id]);

        if (resultado.affectedRows !== 1) {
            throw crearError(
                'El estado del evento cambió.',
                409
            );
        }

        await connection.commit();

        return regresar(
            res,
            id,
            'Evento finalizado correctamente. ' +
            'Se conservaron los pagos, la inspección ' +
            'y el resultado del depósito.',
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

        console.error(
            'Error al finalizar evento:',
            error
        );

        return regresar(
            res,
            id,
            error.status
                ? error.message
                : 'No se pudo finalizar el evento.'
        );

    } finally {
        if (connection) connection.release();
    }
};
