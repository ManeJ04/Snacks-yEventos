const conexion = require('../database/db');

// ==========================================
// SPRINT 6 - CONTROL DE CAJA
// SNACKS & MORE
// ==========================================

const db = conexion.promise();

// ==========================================
// FUNCIONES AUXILIARES
// ==========================================

function permitir(req, res, roles = ['admin', 'cajero']) {
    if (!roles.includes(req.usuario?.rol)) {
        res.status(403).send(
            'No tienes permisos para acceder a esta sección.'
        );
        return false;
    }

    return true;
}

function idValido(valor) {
    const n = Number(valor);
    return Number.isSafeInteger(n) && n > 0;
}

function dinero(valor) {
    const texto = String(valor ?? '').trim();

    const partes = /^(\d{1,10})(?:\.(\d{1,2}))?$/
        .exec(texto);

    if (!partes) return null;

    const total =
        Number(partes[1]) * 100 +
        Number((partes[2] || '').padEnd(2, '0'));

    return Number.isSafeInteger(total)
        ? total
        : null;
}

function aCentavos(valor) {
    return Math.round(Number(valor) * 100);
}

function aPesos(centavos) {
    return (centavos / 100).toFixed(2);
}

function redirigir(
    res,
    ruta,
    mensaje,
    correcto = false
) {
    return res.redirect(
        `${ruta}?${correcto ? 'ok' : 'error'}=` +
        encodeURIComponent(mensaje)
    );
}

async function revertir(connection) {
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

async function consultarTotales(connection, turnoId) {
    const [filas] = await connection.query(`
        SELECT
            metodo_pago,

            COALESCE(
                SUM(
                    CASE
                        WHEN movimiento = 'cobro'
                            THEN monto
                        ELSE -monto
                    END
                ),
                0
            ) AS neto

        FROM movimientos_caja

        WHERE turno_id = ?

        GROUP BY metodo_pago
    `, [turnoId]);

    const totales = {
        efectivo: 0,
        tarjeta: 0,
        transferencia: 0
    };

    for (const fila of filas) {
        if (
            Object.prototype.hasOwnProperty.call(
                totales,
                fila.metodo_pago
            )
        ) {
            totales[fila.metodo_pago] =
                aCentavos(fila.neto);
        }
    }

    return totales;
}

// ==========================================
// 1. PANTALLA DEL TURNO ACTUAL
// ==========================================

exports.getMiCaja = async (req, res) => {
    if (!permitir(req, res)) return;

    try {
        const [abiertos] = await db.query(`
            SELECT
                id,
                estado,
                saldo_inicial,

                DATE_FORMAT(
                    abierto_en,
                    '%d/%m/%Y %H:%i:%s'
                ) AS abierto_texto

            FROM turnos_caja

            WHERE cajero_id = ?
              AND estado = 'abierto'

            LIMIT 1
        `, [req.usuario.id]);

        const [anteriores] = await db.query(`
            SELECT
                id,
                estado,

                DATE_FORMAT(
                    abierto_en,
                    '%d/%m/%Y %H:%i'
                ) AS abierto_texto,

                DATE_FORMAT(
                    cerrado_en,
                    '%d/%m/%Y %H:%i'
                ) AS cerrado_texto

            FROM turnos_caja

            WHERE cajero_id = ?
              AND estado <> 'abierto'

            ORDER BY id DESC
            LIMIT 10
        `, [req.usuario.id]);

        res.set('Cache-Control', 'no-store');

        return res.render('caja_turno', {
            usuario: req.usuario,
            turno: abiertos[0] || null,
            anteriores,
            mensaje: req.query.ok || '',
            error: req.query.error || ''
        });

    } catch (error) {
        console.error(
            'Error consultando turno de caja:',
            error
        );

        return res.status(500).send(
            'No se pudo consultar el turno de caja.'
        );
    }
};

// ==========================================
// 2. APERTURA DE TURNO
// ==========================================

exports.abrirTurno = async (req, res) => {
    if (!permitir(req, res)) return;

    const saldo = dinero(req.body?.saldo_inicial);

    if (saldo === null) {
        return redirigir(
            res,
            '/caja/turno',
            'Ingresa un saldo inicial válido.'
        );
    }

    try {
        const [resultado] = await db.query(`
            INSERT INTO turnos_caja (
                cajero_id,
                abierto_por,
                saldo_inicial,
                estado
            )
            VALUES (?, ?, ?, 'abierto')
        `, [
            req.usuario.id,
            req.usuario.id,
            aPesos(saldo)
        ]);

        return redirigir(
            res,
            '/caja/turno',
            `Turno #${resultado.insertId} abierto correctamente.`,
            true
        );

    } catch (error) {
        console.error(
            'Error al abrir turno:',
            error
        );

        if (error.code === 'ER_DUP_ENTRY') {
            return redirigir(
                res,
                '/caja/turno',
                'Ya tienes un turno abierto. Debes cerrarlo primero.'
            );
        }

        return redirigir(
            res,
            '/caja/turno',
            'No se pudo abrir el turno.'
        );
    }
};

// ==========================================
// 3. CIERRE DE CAJA A CIEGAS
// ==========================================

exports.cerrarTurno = async (req, res) => {
    if (!permitir(req, res)) return;

    const declaradoEfectivo = dinero(
        req.body?.declarado_efectivo
    );

    const declaradoTarjeta = dinero(
        req.body?.declarado_tarjeta
    );

    const declaradoTransferencia = dinero(
        req.body?.declarado_transferencia
    );

    const observaciones = String(
        req.body?.observaciones_cierre || ''
    ).trim();

    if (
        declaradoEfectivo === null ||
        declaradoTarjeta === null ||
        declaradoTransferencia === null ||
        observaciones.length > 1000
    ) {
        return redirigir(
            res,
            '/caja/turno',
            'Revisa los importes declarados y las observaciones.'
        );
    }

    let connection;

    try {
        connection = await db.getConnection();

        await connection.beginTransaction();

        const [turnos] = await connection.query(`
            SELECT
                id,
                saldo_inicial

            FROM turnos_caja

            WHERE cajero_id = ?
              AND estado = 'abierto'

            FOR UPDATE
        `, [req.usuario.id]);

        if (turnos.length !== 1) {
            throw new Error(
                'No tienes un turno abierto para cerrar.'
            );
        }

        const turno = turnos[0];

        // Estos valores se calculan en el servidor.
        // Nunca se envían a la pantalla del cajero.
        const movimientos = await consultarTotales(
            connection,
            turno.id
        );

        const esperado = {
            efectivo:
                aCentavos(turno.saldo_inicial) +
                movimientos.efectivo,

            tarjeta:
                movimientos.tarjeta,

            transferencia:
                movimientos.transferencia
        };

        const diferencia = {
            efectivo:
                declaradoEfectivo -
                esperado.efectivo,

            tarjeta:
                declaradoTarjeta -
                esperado.tarjeta,

            transferencia:
                declaradoTransferencia -
                esperado.transferencia
        };

        // Un solo corte por turno.
        await connection.query(`
            INSERT INTO cortes_caja (
                turno_id,

                esperado_efectivo,
                esperado_tarjeta,
                esperado_transferencia,

                declarado_efectivo,
                declarado_tarjeta,
                declarado_transferencia,

                diferencia_efectivo,
                diferencia_tarjeta,
                diferencia_transferencia,

                estado
            )
            VALUES (
                ?,
                ?, ?, ?,
                ?, ?, ?,
                ?, ?, ?,
                'pendiente_revision'
            )
        `, [
            turno.id,

            aPesos(esperado.efectivo),
            aPesos(esperado.tarjeta),
            aPesos(esperado.transferencia),

            aPesos(declaradoEfectivo),
            aPesos(declaradoTarjeta),
            aPesos(declaradoTransferencia),

            aPesos(diferencia.efectivo),
            aPesos(diferencia.tarjeta),
            aPesos(diferencia.transferencia)
        ]);

        const [actualizacion] = await connection.query(`
            UPDATE turnos_caja

            SET
                estado = 'cerrado',
                cerrado_en = NOW(),
                cerrado_por = ?,

                declarado_efectivo = ?,
                declarado_tarjeta = ?,
                declarado_transferencia = ?,

                observaciones_cierre = ?

            WHERE id = ?
              AND estado = 'abierto'
        `, [
            req.usuario.id,

            aPesos(declaradoEfectivo),
            aPesos(declaradoTarjeta),
            aPesos(declaradoTransferencia),

            observaciones || null,
            turno.id
        ]);

        if (actualizacion.affectedRows !== 1) {
            throw new Error(
                'El turno cambió de estado durante el cierre.'
            );
        }

        await connection.commit();

        // No mostrar diferencias ni acumulados.
        return redirigir(
            res,
            '/caja/turno',
            `Turno #${turno.id} cerrado. ` +
            'El corte fue enviado a revisión administrativa.',
            true
        );

    } catch (error) {
        await revertir(connection);

        console.error(
            'Error al cerrar turno:',
            error
        );

        return redirigir(
            res,
            '/caja/turno',
            'No se pudo cerrar el turno. ' +
            'Comprueba que siga abierto y vuelve a intentarlo.'
        );

    } finally {
        if (connection) connection.release();
    }
};

// ==========================================
// 4. ADMINISTRACIÓN - CONSULTAR CORTES
// ==========================================

exports.getCortes = async (req, res) => {
    if (!permitir(req, res, ['admin'])) return;

    const corteId = req.params.id
        ? Number(req.params.id)
        : null;

    if (corteId !== null && !idValido(corteId)) {
        return res.status(400).send(
            'Folio de corte inválido.'
        );
    }

    try {
        const [cortes] = await db.query(`
            SELECT
                c.id,
                c.turno_id,
                c.estado,

                u.nombre AS cajero_nombre,
                u.apellido AS cajero_apellido,

                DATE_FORMAT(
                    t.abierto_en,
                    '%d/%m/%Y %H:%i'
                ) AS apertura_texto,

                DATE_FORMAT(
                    t.cerrado_en,
                    '%d/%m/%Y %H:%i'
                ) AS cierre_texto

            FROM cortes_caja c

            INNER JOIN turnos_caja t
                ON t.id = c.turno_id

            INNER JOIN usuarios u
                ON u.id = t.cajero_id

            ORDER BY c.id DESC
            LIMIT 100
        `);

        let seleccionado = null;
        let movimientos = [];

        if (corteId !== null) {
            const [detalles] = await db.query(`
                SELECT
                    c.*,

                    t.saldo_inicial,
                    t.observaciones_cierre,

                    u.nombre AS cajero_nombre,
                    u.apellido AS cajero_apellido,

                    DATE_FORMAT(
                        t.abierto_en,
                        '%d/%m/%Y %H:%i:%s'
                    ) AS apertura_texto,

                    DATE_FORMAT(
                        t.cerrado_en,
                        '%d/%m/%Y %H:%i:%s'
                    ) AS cierre_texto,

                    DATE_FORMAT(
                        c.revisado_en,
                        '%d/%m/%Y %H:%i'
                    ) AS revision_texto

                FROM cortes_caja c

                INNER JOIN turnos_caja t
                    ON t.id = c.turno_id

                INNER JOIN usuarios u
                    ON u.id = t.cajero_id

                WHERE c.id = ?
            `, [corteId]);

            seleccionado = detalles[0] || null;

            if (!seleccionado) {
                return res.status(404).send(
                    'Corte no encontrado.'
                );
            }

            const [filas] = await db.query(`
                SELECT
                    id,
                    origen,
                    referencia_origen,
                    referencia_pago_original,
                    movimiento,
                    concepto,
                    metodo_pago,
                    monto,
                    nombre_pagador,

                    DATE_FORMAT(
                        fecha_movimiento,
                        '%d/%m/%Y %H:%i:%s'
                    ) AS fecha_texto

                FROM movimientos_caja

                WHERE turno_id = ?

                ORDER BY id ASC
            `, [seleccionado.turno_id]);

            movimientos = filas;
        }

        res.set('Cache-Control', 'no-store');

        return res.render('admin_cortes_caja', {
            usuario: req.usuario,
            cortes,
            seleccionado,
            movimientos,
            mensaje: req.query.ok || '',
            error: req.query.error || ''
        });

    } catch (error) {
        console.error(
            'Error consultando cortes:',
            error
        );

        return res.status(500).send(
            'No se pudieron consultar los cortes.'
        );
    }
};

// ==========================================
// 5. ADMINISTRACIÓN - REVISAR CORTE
// ==========================================

exports.revisarCorte = async (req, res) => {
    if (!permitir(req, res, ['admin'])) return;

    const id = Number(req.params.id);

    if (!idValido(id)) {
        return res.status(400).send(
            'Folio de corte inválido.'
        );
    }

    const observaciones = String(
        req.body?.observaciones_revision || ''
    ).trim();

    if (observaciones.length > 1000) {
        return redirigir(
            res,
            `/admin/caja/cortes/${id}`,
            'Las observaciones son demasiado largas.'
        );
    }

    let connection;

    try {
        connection = await db.getConnection();

        await connection.beginTransaction();

        const [filas] = await connection.query(`
            SELECT *
            FROM cortes_caja
            WHERE id = ?
            FOR UPDATE
        `, [id]);

        if (!filas.length) {
            throw new Error('Corte no encontrado.');
        }

        const corte = filas[0];

        if (corte.estado !== 'pendiente_revision') {
            throw new Error(
                'Este corte ya fue revisado.'
            );
        }

        const sinDiferencias =
            aCentavos(corte.diferencia_efectivo) === 0 &&
            aCentavos(corte.diferencia_tarjeta) === 0 &&
            aCentavos(corte.diferencia_transferencia) === 0;

        const nuevoEstado = sinDiferencias
            ? 'cuadrado'
            : 'con_diferencias';

        if (!sinDiferencias && !observaciones) {
            throw new Error(
                'Debes documentar las diferencias encontradas.'
            );
        }

        await connection.query(`
            UPDATE cortes_caja

            SET
                estado = ?,
                observaciones_revision = ?,
                revisado_por = ?,
                revisado_en = NOW()

            WHERE id = ?
              AND estado = 'pendiente_revision'
        `, [
            nuevoEstado,
            observaciones || null,
            req.usuario.id,
            id
        ]);

        await connection.query(`
            UPDATE turnos_caja

            SET estado = 'revisado'

            WHERE id = ?
              AND estado = 'cerrado'
        `, [corte.turno_id]);

        await connection.commit();

        return redirigir(
            res,
            `/admin/caja/cortes/${id}`,
            sinDiferencias
                ? 'Corte revisado y cuadrado correctamente.'
                : 'Corte revisado. Se documentaron diferencias.',
            true
        );

    } catch (error) {
        await revertir(connection);

        console.error(
            'Error revisando corte:',
            error
        );

        return redirigir(
            res,
            `/admin/caja/cortes/${id}`,
            error.message || 'No se pudo revisar el corte.'
        );

    } finally {
        if (connection) connection.release();
    }
};