const conexion = require('../database/db');

// ==========================================
// SPRINT 5 - PAGOS DE BRINCOLINES
// ==========================================

const METODOS = [
    'efectivo',
    'tarjeta',
    'transferencia'
];

const CONCEPTOS = [
    'renta',
    'garantia',
    'danos'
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
    const numero = Number(valor);

    return Number.isSafeInteger(numero) &&
           numero > 0;
}

function marcado(valor) {
    return valor === '1' ||
           valor === 'on' ||
           valor === true ||
           valor === 1;
}

function centavos(valor) {
    const texto = String(valor ?? '').trim();

    const match = /^(\d{1,8})(?:\.(\d{1,2}))?$/
        .exec(texto);

    if (!match) return null;

    const enteros = Number(match[1]) * 100;
    const decimales = Number(
        (match[2] || '').padEnd(2, '0')
    );

    return enteros + decimales;
}

function pesos(valor) {
    return (valor / 100).toFixed(2);
}

function errorDatos(mensaje, status = 400) {
    const error = new Error(mensaje);
    error.status = status;

    return error;
}

function rutaPagos(id) {
    return `/caja/brincolines/rentas/${id}/pagos`;
}

function regresar(
    res,
    ruta,
    mensaje,
    correcto = false
) {
    const parametro = correcto ? 'ok' : 'error';

    return res.redirect(
        `${ruta}?${parametro}=` +
        encodeURIComponent(mensaje)
    );
}

async function rollbackSeguro(connection) {
    if (!connection) return;

    try {
        await connection.rollback();
    } catch (error) {
        console.error(
            'No se pudo revertir la transacción:',
            error
        );
    }
}

async function buscarRenta(db, id, bloquear = false) {
    const [filas] = await db.query(`
        SELECT
            r.*,
            b.id AS brincolin_id,
            b.codigo AS brincolin_codigo,
            b.nombre AS brincolin_nombre,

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

        WHERE r.id = ?

        ${bloquear ? 'FOR UPDATE' : ''}
    `, [id]);

    return filas[0] || null;
}

async function obtenerRevision(db, id) {
    const [filas] = await db.query(`
        SELECT *
        FROM revisiones_rentas_brincolines
        WHERE renta_id = ?
    `, [id]);

    return filas[0] || null;
}

async function movimientosRenta(db, id) {
    const [filas] = await db.query(`
        SELECT
            p.id,
            p.renta_id,
            p.movimiento,
            p.concepto,
            p.metodo_pago,
            p.monto,
            p.nombre_pagador,
            p.pago_origen_id,

            DATE_FORMAT(
                p.fecha_movimiento,
                '%d/%m/%Y %H:%i'
            ) AS fecha_texto

        FROM pagos_rentas_brincolines p

        WHERE p.renta_id = ?

        ORDER BY p.id DESC
    `, [id]);

    const neto = {
        renta: 0,
        garantia: 0,
        danos: 0
    };

    const cobrados = {
        renta: 0,
        garantia: 0,
        danos: 0
    };

    const devueltos = {
        renta: 0,
        garantia: 0,
        danos: 0
    };

    for (const movimiento of filas) {
        if (!CONCEPTOS.includes(movimiento.concepto)) {
            continue;
        }

        const importe = centavos(movimiento.monto);

        if (importe === null) {
            throw new Error(
                'Hay un movimiento con importe inválido.'
            );
        }

        if (movimiento.movimiento === 'cobro') {
            cobrados[movimiento.concepto] += importe;
            neto[movimiento.concepto] += importe;

        } else if (movimiento.movimiento === 'devolucion') {
            devueltos[movimiento.concepto] += importe;
            neto[movimiento.concepto] -= importe;
        }
    }

    return {
        filas,
        neto,
        cobrados,
        devueltos
    };
}

function importesRequeridos(renta, revision) {
    return {
        renta: centavos(renta.precio_acordado),
        garantia: centavos(renta.deposito_acordado),
        danos: revision && revision.resuelto_en
            ? centavos(revision.cargo_adicional)
            : 0
    };
}

// ==========================================
// 1. PANTALLA DE PAGOS Y GARANTÍA
// ==========================================

exports.getPagos = async (req, res) => {
    if (!acceso(req, res)) return;

    const id = Number(req.params.id);

    if (!idValido(id)) {
        return res.status(400).send(
            'ID de renta inválido.'
        );
    }

    try {
        const db = conexion.promise();

        const renta = await buscarRenta(db, id);

        if (!renta) {
            return res.status(404).send(
                'Renta no encontrada.'
            );
        }

        const revision = await obtenerRevision(db, id);
        const pagos = await movimientosRenta(db, id);

        const requeridos = importesRequeridos(
            renta,
            revision
        );

        if (
            requeridos.renta === null ||
            requeridos.garantia === null ||
            requeridos.danos === null
        ) {
            throw new Error('Importes de renta inválidos.');
        }

        const pendientes = {
            renta: Math.max(
                0,
                requeridos.renta - pagos.neto.renta
            ),

            garantia: Math.max(
                0,
                requeridos.garantia - pagos.neto.garantia
            ),

            danos: Math.max(
                0,
                requeridos.danos - pagos.neto.danos
            )
        };

        const puedeEntregar =
            renta.estado === 'reservada' &&
            pendientes.renta === 0 &&
            pendientes.garantia === 0;

        // Cobros originales que todavía tienen
        // saldo susceptible de devolución.
        const originales = pagos.filas
            .filter(pago =>
                pago.movimiento === 'cobro' &&
                ['renta', 'garantia'].includes(
                    pago.concepto
                )
            )
            .map(pago => {
                const totalDevuelto = pagos.filas
                    .filter(item =>
                        item.movimiento === 'devolucion' &&
                        Number(item.pago_origen_id) ===
                        Number(pago.id)
                    )
                    .reduce(
                        (suma, item) =>
                            suma + centavos(item.monto),
                        0
                    );

                return {
                    ...pago,
                    saldo: centavos(pago.monto) -
                           totalDevuelto
                };
            })
            .filter(pago => pago.saldo > 0);

        res.set('Cache-Control', 'no-store');

        return res.render(
            'renta_brincolin_pagos',
            {
                usuario: req.usuario,
                renta,
                revision,
                pagos: pagos.filas,
                neto: pagos.neto,
                cobrados: pagos.cobrados,
                devueltos: pagos.devueltos,
                requeridos,
                pendientes,
                originales,
                puedeEntregar,
                mensaje: req.query.ok || '',
                error: req.query.error || ''
            }
        );

    } catch (error) {
        console.error(
            'Error al consultar pagos de brincolín:',
            error
        );

        return res.status(500).send(
            'No se pudieron consultar los pagos.'
        );
    }
};

// ==========================================
// 2. REGISTRAR COBRO
// ==========================================

exports.registrarPago = async (req, res) => {
    if (!acceso(req, res)) return;

    const id = Number(req.params.id);
    const concepto = String(req.body?.concepto || '');
    const metodo = String(req.body?.metodo_pago || '');

    const pagador = String(
        req.body?.nombre_pagador || ''
    ).trim();

    const monto = centavos(req.body?.monto);

    if (!idValido(id)) {
        return res.status(400).send(
            'ID de renta inválido.'
        );
    }

    if (
        !CONCEPTOS.includes(concepto) ||
        !METODOS.includes(metodo) ||
        !pagador ||
        pagador.length > 120 ||
        monto === null ||
        monto <= 0
    ) {
        return regresar(
            res,
            rutaPagos(id),
            'Revisa el concepto, método, importe y pagador.'
        );
    }

    let connection;

    try {
        connection =
            await conexion.promise().getConnection();

        await connection.beginTransaction();

        const renta = await buscarRenta(
            connection,
            id,
            true
        );

        if (!renta) {
            throw errorDatos('Renta no encontrada.', 404);
        }

        const revision = await obtenerRevision(
            connection,
            id
        );

        if (concepto === 'danos') {
            if (
                renta.estado !== 'finalizada' ||
                !revision?.resuelto_en
            ) {
                throw errorDatos(
                    'Primero debe finalizarse la renta ' +
                    'y autorizarse el cargo por daños.'
                );
            }

        } else if (renta.estado !== 'reservada') {
            throw errorDatos(
                'La renta y garantía solo se cobran ' +
                'antes de entregar el brincolín.'
            );
        }

        const requeridos = importesRequeridos(
            renta,
            revision
        );

        const requerimiento = requeridos[concepto];

        if (
            requerimiento === null ||
            requerimiento <= 0
        ) {
            throw errorDatos(
                'Este concepto no tiene un importe pendiente.'
            );
        }

        const pagos = await movimientosRenta(
            connection,
            id
        );

        const pendiente =
            requerimiento - pagos.neto[concepto];

        if (pendiente <= 0) {
            throw errorDatos(
                'Este concepto ya está cubierto.'
            );
        }

        if (monto > pendiente) {
            throw errorDatos(
                'El pago supera el saldo pendiente. ' +
                `Máximo: $${pesos(pendiente)}.`
            );
        }

        await connection.query(`
            INSERT INTO pagos_rentas_brincolines
                (
                    renta_id,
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
                ?,
                ?,
                ?,
                ?,
                ?
            )
        `, [
            id,
            concepto,
            metodo,
            pesos(monto),
            pagador,
            req.usuario.id
        ]);

        await connection.commit();

        return regresar(
            res,
            rutaPagos(id),
            `Pago de $${pesos(monto)} registrado correctamente.`,
            true
        );

    } catch (error) {
        await rollbackSeguro(connection);

        console.error(
            'Error al registrar pago de brincolín:',
            error
        );

        return regresar(
            res,
            rutaPagos(id),
            error.status
                ? error.message
                : 'No se pudo registrar el pago.'
        );

    } finally {
        if (connection) connection.release();
    }
};

// ==========================================
// 3. VERIFICAR PAGOS ANTES DE ENTREGAR
// ==========================================

exports.validarPagoAntesDeEntrega = async (
    req,
    res,
    next
) => {
    if (!acceso(req, res)) return;

    const id = Number(req.params.id);

    if (!idValido(id)) {
        return res.status(400).send(
            'ID de renta inválido.'
        );
    }

    try {
        const db = conexion.promise();

        const renta = await buscarRenta(db, id);

        if (!renta) {
            return regresar(
                res,
                '/caja/brincolines',
                'Renta no encontrada.'
            );
        }

        if (renta.estado !== 'reservada') {
            return regresar(
                res,
                rutaPagos(id),
                'Esta renta no se encuentra pendiente de entrega.'
            );
        }

        const pagos = await movimientosRenta(db, id);

        const rentaRequerida = centavos(
            renta.precio_acordado
        );

        const garantiaRequerida = centavos(
            renta.deposito_acordado
        );

        if (
            pagos.neto.renta !== rentaRequerida ||
            pagos.neto.garantia !== garantiaRequerida
        ) {
            return regresar(
                res,
                rutaPagos(id),
                'Primero debes cubrir completamente ' +
                'la renta y el depósito de garantía.'
            );
        }

        return next();

    } catch (error) {
        console.error(
            'Error al validar pagos antes de entrega:',
            error
        );

        return res.status(500).send(
            'No se pudo comprobar el estado de los pagos.'
        );
    }
};

// ==========================================
// 4. RECIBIR BRINCOLÍN E INSPECCIONAR
// ==========================================

exports.devolverRenta = async (req, res) => {
    if (!acceso(req, res)) return;

    const id = Number(req.params.id);

    if (!idValido(id)) {
        return res.status(400).send('ID inválido.');
    }

    const verificado = marcado(
        req.body?.devolucion_verificada
    );

    const noInstalado = marcado(
        req.body?.no_instalado
    );

    const danado = marcado(
        req.body?.danos_detectados
    );

    const descripcion = String(
        req.body?.observaciones_devolucion || ''
    ).trim();

    if (!verificado) {
        return regresar(
            res,
            '/caja/brincolines',
            'Confirma que la unidad regresó físicamente.'
        );
    }

    if (
        descripcion.length > 2000 ||
        ((noInstalado || danado) && !descripcion)
    ) {
        return regresar(
            res,
            '/caja/brincolines',
            'Describe cualquier daño o instalación fallida.'
        );
    }

    let connection;

    try {
        connection =
            await conexion.promise().getConnection();

        await connection.beginTransaction();

        const renta = await buscarRenta(
            connection,
            id,
            true
        );

        if (!renta || renta.estado !== 'en_uso') {
            throw errorDatos(
                'Solo puedes recibir unidades que están en uso.'
            );
        }

        const [ocupaciones] = await connection.query(`
            SELECT id, brincolin_id

            FROM ocupaciones_brincolines

            WHERE renta_domicilio_id = ?
              AND estado = 'en_uso'

            FOR UPDATE
        `, [id]);

        if (ocupaciones.length !== 1) {
            throw errorDatos(
                'No se encontró la ocupación activa.'
            );
        }

        const revisionExistente =
            await obtenerRevision(connection, id);

        if (revisionExistente) {
            throw errorDatos(
                'La devolución ya tiene una inspección registrada.'
            );
        }

        await connection.query(`
            INSERT INTO revisiones_rentas_brincolines
                (
                    renta_id,
                    instalado_correctamente,
                    danos_detectados,
                    descripcion,
                    inspeccion_por
                )

            VALUES (?, ?, ?, ?, ?)
        `, [
            id,
            noInstalado ? 0 : 1,
            danado ? 1 : 0,
            descripcion || null,
            req.usuario.id
        ]);

        const [actualizacion] = await connection.query(`
            UPDATE rentas_brincolines

            SET estado = 'finalizada',
                fecha_devolucion = NOW()

            WHERE id = ?
              AND estado = 'en_uso'
        `, [id]);

        if (actualizacion.affectedRows !== 1) {
            throw errorDatos(
                'La renta cambió de estado.',
                409
            );
        }

        await connection.query(`
            UPDATE ocupaciones_brincolines

            SET estado = 'liberado',
                liberado_en = NOW()

            WHERE renta_domicilio_id = ?
              AND estado = 'en_uso'
        `, [id]);

        if (danado) {
            await connection.query(`
                UPDATE brincolines

                SET estado_fisico = 'mantenimiento'

                WHERE id = ?
            `, [renta.brincolin_id]);
        }

        await connection.commit();

        return regresar(
            res,
            rutaPagos(id),
            danado
                ? 'Devolución registrada. La unidad quedó en ' +
                  'mantenimiento hasta su reparación.'
                : 'Devolución registrada. La unidad fue liberada. ' +
                  'Falta resolver la garantía.',
            true
        );

    } catch (error) {
        await rollbackSeguro(connection);

        console.error(
            'Error al recibir brincolín:',
            error
        );

        return regresar(
            res,
            '/caja/brincolines',
            error.status
                ? error.message
                : 'No se pudo registrar la devolución.'
        );

    } finally {
        if (connection) connection.release();
    }
};

// ==========================================
// 5. CANCELAR RENTA NO ENTREGADA
// SOLO ADMINISTRADOR
// ==========================================

exports.cancelarRenta = async (req, res) => {
    if (!acceso(req, res, ['admin'])) return;

    const id = Number(req.params.id);

    if (!idValido(id)) {
        return res.status(400).send('ID inválido.');
    }

    const motivo = String(
        req.body?.motivo_cancelacion || ''
    ).trim();

    if (!motivo || motivo.length > 500) {
        return regresar(
            res,
            '/caja/brincolines',
            'Indica el motivo de cancelación.'
        );
    }

    let connection;

    try {
        connection =
            await conexion.promise().getConnection();

        await connection.beginTransaction();

        const renta = await buscarRenta(
            connection,
            id,
            true
        );

        if (!renta || renta.estado !== 'reservada') {
            throw errorDatos(
                'Solo se pueden cancelar rentas no entregadas.'
            );
        }

        const [resultado] = await connection.query(`
            UPDATE ocupaciones_brincolines

            SET estado = 'cancelado',
                liberado_en = NOW()

            WHERE renta_domicilio_id = ?
              AND estado = 'reservado'
        `, [id]);

        if (resultado.affectedRows !== 1) {
            throw errorDatos(
                'La ocupación cambió de estado.',
                409
            );
        }

        await connection.query(`
            UPDATE rentas_brincolines

            SET
                estado = 'cancelada',
                observaciones = CONCAT_WS(
                    CHAR(10),
                    NULLIF(observaciones, ''),
                    ?
                )

            WHERE id = ?
        `, [
            'CANCELACIÓN: ' + motivo,
            id
        ]);

        await connection.commit();

        return regresar(
            res,
            rutaPagos(id),
            'Renta cancelada y unidad liberada. ' +
            'Si existen pagos, revisa las devoluciones pendientes.',
            true
        );

    } catch (error) {
        await rollbackSeguro(connection);

        console.error('Error al cancelar renta:', error);

        return regresar(
            res,
            '/caja/brincolines',
            error.status
                ? error.message
                : 'No se pudo cancelar la renta.'
        );

    } finally {
        if (connection) connection.release();
    }
};

// ==========================================
// 6. RESOLVER GARANTÍA Y AUTORIZAR DAÑOS
// SOLO ADMINISTRADOR
// ==========================================

exports.resolverGarantia = async (req, res) => {
    if (!acceso(req, res, ['admin'])) return;

    const id = Number(req.params.id);

    if (!idValido(id)) {
        return res.status(400).send('ID inválido.');
    }

    const retenido = centavos(
        req.body?.monto_retenido
    );

    const cargo = centavos(
        req.body?.cargo_adicional
    );

    const motivo = String(
        req.body?.motivo_resolucion || ''
    ).trim();

    if (
        retenido === null ||
        cargo === null ||
        motivo.length > 500
    ) {
        return regresar(
            res,
            rutaPagos(id),
            'Verifica los importes y el motivo.'
        );
    }

    let connection;

    try {
        connection =
            await conexion.promise().getConnection();

        await connection.beginTransaction();

        const renta = await buscarRenta(
            connection,
            id,
            true
        );

        if (!renta || renta.estado !== 'finalizada') {
            throw errorDatos(
                'La garantía se resuelve después ' +
                'de recibir y revisar físicamente el brincolín.'
            );
        }

        const [revisiones] = await connection.query(`
            SELECT *
            FROM revisiones_rentas_brincolines
            WHERE renta_id = ?
            FOR UPDATE
        `, [id]);

        if (!revisiones.length) {
            throw errorDatos(
                'No se encontró la inspección.'
            );
        }

        const revision = revisiones[0];

        if (revision.resuelto_en) {
            throw errorDatos(
                'La garantía ya fue resuelta.'
            );
        }

        const garantia = centavos(
            renta.deposito_acordado
        );

        const pagos = await movimientosRenta(
            connection,
            id
        );

        if (
            garantia === null ||
            pagos.neto.garantia !== garantia
        ) {
            throw errorDatos(
                'El depósito recibido no coincide ' +
                'con la garantía contratada.'
            );
        }

        if (retenido > garantia) {
            throw errorDatos(
                'No puedes retener más que el depósito.'
            );
        }

        if (
            (retenido > 0 || cargo > 0) &&
            Number(revision.danos_detectados) !== 1
        ) {
            throw errorDatos(
                'Solo se permiten retenciones por daños ' +
                'cuando la revisión los documenta.'
            );
        }

        if (
            (retenido > 0 || cargo > 0) &&
            !motivo
        ) {
            throw errorDatos(
                'Debes indicar el motivo de la penalización.'
            );
        }

        await connection.query(`
            UPDATE revisiones_rentas_brincolines

            SET
                monto_retenido = ?,
                cargo_adicional = ?,
                motivo_resolucion = ?,
                resuelto_en = NOW(),
                resuelto_por = ?

            WHERE renta_id = ?
              AND resuelto_en IS NULL
        `, [
            pesos(retenido),
            pesos(cargo),
            motivo || null,
            req.usuario.id,
            id
        ]);

        await connection.commit();

        return regresar(
            res,
            rutaPagos(id),
            'Garantía resuelta. Ahora se pueden ' +
            'registrar las devoluciones autorizadas ' +
            'y los cargos adicionales.',
            true
        );

    } catch (error) {
        await rollbackSeguro(connection);

        console.error(
            'Error al resolver garantía:',
            error
        );

        return regresar(
            res,
            rutaPagos(id),
            error.status
                ? error.message
                : 'No se pudo resolver la garantía.'
        );

    } finally {
        if (connection) connection.release();
    }
};

// ==========================================
// 7. REGISTRAR DEVOLUCIÓN DE DINERO
// SOLO ADMINISTRADOR
// ==========================================

exports.registrarDevolucion = async (req, res) => {
    if (!acceso(req, res, ['admin'])) return;

    const id = Number(req.params.id);
    const origenId = Number(req.body?.pago_origen_id);

    const monto = centavos(req.body?.monto);

    if (!idValido(id)) {
        return res.status(400).send('ID inválido.');
    }

    if (
        !idValido(origenId) ||
        monto === null ||
        monto <= 0 ||
        !marcado(req.body?.devolucion_realizada)
    ) {
        return regresar(
            res,
            rutaPagos(id),
            'Selecciona un pago, indica el importe ' +
            'y confirma que la devolución ya fue realizada.'
        );
    }

    let connection;

    try {
        connection =
            await conexion.promise().getConnection();

        await connection.beginTransaction();

        const renta = await buscarRenta(
            connection,
            id,
            true
        );

        if (!renta) {
            throw errorDatos('Renta no encontrada.', 404);
        }

        const [originales] = await connection.query(`
            SELECT *
            FROM pagos_rentas_brincolines

            WHERE id = ?
              AND renta_id = ?
              AND movimiento = 'cobro'
              AND concepto IN ('renta', 'garantia')

            FOR UPDATE
        `, [origenId, id]);

        if (!originales.length) {
            throw errorDatos(
                'No se encontró el cobro original.'
            );
        }

        const original = originales[0];

        const revision = await obtenerRevision(
            connection,
            id
        );

        if (renta.estado === 'cancelada') {
            // En una renta cancelada el administrador
            // puede devolver importes ya cobrados.

        } else if (
            renta.estado === 'finalizada' &&
            original.concepto === 'garantia' &&
            revision?.resuelto_en
        ) {
            // Una renta finalizada permite devolver
            // la parte no retenida de su garantía.

        } else {
            throw errorDatos(
                'Este pago todavía no puede devolverse.'
            );
        }

        const pagos = await movimientosRenta(
            connection,
            id
        );

        const originalCentavos = centavos(
            original.monto
        );

        const devueltoOrigen = pagos.filas
            .filter(pago =>
                pago.movimiento === 'devolucion' &&
                Number(pago.pago_origen_id) === origenId
            )
            .reduce(
                (suma, pago) =>
                    suma + centavos(pago.monto),
                0
            );

        const saldoOriginal =
            originalCentavos - devueltoOrigen;

        let limiteGlobal =
            pagos.neto[original.concepto];

        if (renta.estado === 'finalizada') {
            const retenido = centavos(
                revision.monto_retenido
            );

            limiteGlobal = Math.max(
                0,
                pagos.neto.garantia - retenido
            );
        }

        const maximo = Math.min(
            saldoOriginal,
            limiteGlobal
        );

        if (monto > maximo || maximo <= 0) {
            throw errorDatos(
                'La devolución supera el importe autorizado. ' +
                `Máximo: $${pesos(Math.max(0, maximo))}.`
            );
        }

        // La devolución conserva de forma obligatoria
        // el pagador y método del cobro original.
        await connection.query(`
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
                ?,
                ?,
                ?,
                ?,
                ?,
                ?
            )
        `, [
            id,
            original.concepto,
            original.metodo_pago,
            pesos(monto),
            original.nombre_pagador,
            origenId,
            req.usuario.id
        ]);

        await connection.commit();

        return regresar(
            res,
            rutaPagos(id),
            `Devolución de $${pesos(monto)} registrada ` +
            `y vinculada al pago #${origenId}.`,
            true
        );

    } catch (error) {
        await rollbackSeguro(connection);

        console.error(
            'Error al registrar devolución:',
            error
        );

        return regresar(
            res,
            rutaPagos(id),
            error.status
                ? error.message
                : 'No se pudo registrar la devolución.'
        );

    } finally {
        if (connection) connection.release();
    }
};