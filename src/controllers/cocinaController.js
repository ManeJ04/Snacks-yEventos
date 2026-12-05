
const conexion = require('../database/db');

// ==========================================
// FUNCIONES AUXILIARES
// ==========================================

function tieneAcceso(req, res) {
    const rol = req.usuario?.rol;

    if (!['admin', 'cocina'].includes(rol)) {
        res.status(403).json({
            ok: false,
            error: 'No tienes permiso para consultar comandas.'
        });

        return false;
    }

    return true;
}

function esRepartidor(req, res) {
    if (req.usuario?.rol !== 'repartidor') {
        res.status(403).json({
            ok: false,
            error: 'Solo los repartidores pueden entregar pedidos.'
        });

        return false;
    }

    return true;
}

function idValido(valor) {
    const id = Number(valor);

    return Number.isSafeInteger(id) && id > 0;
}

// ==========================================
// 1. MOSTRAR PANTALLA DE COCINA
// ==========================================

exports.getCocina = (req, res) => {
    if (req.usuario?.rol === 'admin') {
        return res.redirect('/admin/ordenes');
    }

    if (req.usuario?.rol !== 'cocina') {
        return res.redirect('/');
    }

    res.render('cocina', {
        usuario: req.usuario
    });
};

// ==========================================
// 2. MOSTRAR SUPERVISIÓN ADMINISTRATIVA
// ==========================================

exports.getAdminOrdenes = (req, res) => {
    if (req.usuario?.rol !== 'admin') {
        return res.redirect('/');
    }

    res.render('cocina', {
        usuario: req.usuario
    });
};

// ==========================================
// 3. CONSULTAR COMANDAS ACTIVAS
// ==========================================

exports.getComandas = async (req, res) => {
    if (!tieneAcceso(req, res)) return;

    try {
        res.set('Cache-Control', 'no-store');

        // Órdenes pagadas que todavía tienen platillos
        // pendientes, preparando o listos.
        // "puede_cancelar_orden" comprueba todos los
        // detalles de la orden, no solo los visibles.
        const [detalles] = await conexion.promise().query(`
            SELECT
                d.id AS detalle_id,
                d.orden_id,
                d.producto_nombre,
                d.cantidad,
                d.estado_preparacion,
                o.cliente_nombre,
                o.tipo_servicio,
                m.numero AS numero_mesa,

                DATE_FORMAT(
                    o.fecha, '%d/%m/%Y %H:%i'
                ) AS fecha_orden,

                CASE
                    WHEN EXISTS (
                        SELECT 1
                        FROM orden_detalles dp
                        WHERE dp.orden_id = d.orden_id
                          AND dp.estado_preparacion = 'pendiente'
                    )
                    AND NOT EXISTS (
                        SELECT 1
                        FROM orden_detalles da
                        WHERE da.orden_id = d.orden_id
                          AND da.estado_preparacion IN (
                              'preparando',
                              'listo',
                              'entregado'
                          )
                    )
                    THEN 1
                    ELSE 0
                END AS puede_cancelar_orden

            FROM orden_detalles d
            INNER JOIN ordenes o
                ON o.id = d.orden_id

            LEFT JOIN mesas m
                ON m.id = o.mesa_id

            WHERE o.estado_pago = 'pagado'
              AND d.estado_preparacion IN (
                  'pendiente',
                  'preparando',
                  'listo'
              )

            ORDER BY
                o.fecha ASC,
                o.id ASC,
                d.id ASC

            LIMIT 300
        `);

        const ids = detalles.map(
            item => item.detalle_id
        );

        const ingredientesPorDetalle = new Map();

        if (ids.length > 0) {
            const marcadores = ids.map(
                () => '?'
            ).join(',');

            // Consultar los ingredientes exactamente como
            // se guardaron al cobrar la orden.
            const [ingredientes] = await conexion.promise().query(
                `SELECT
                    detalle_id,
                    ingrediente_nombre,
                    accion,
                    cantidad
                 FROM orden_detalle_ingredientes
                 WHERE detalle_id IN (${marcadores})
                 ORDER BY id ASC`,
                ids
            );

            for (const ingrediente of ingredientes) {
                const id = ingrediente.detalle_id;

                if (!ingredientesPorDetalle.has(id)) {
                    ingredientesPorDetalle.set(id, []);
                }

                ingredientesPorDetalle.get(id).push({
                    nombre: ingrediente.ingrediente_nombre,
                    accion: ingrediente.accion,
                    cantidad: ingrediente.cantidad
                });
            }
        }

        const comandas = detalles.map(item => ({
            ...item,
            ingredientes:
                ingredientesPorDetalle.get(item.detalle_id) || []
        }));

        return res.json({
            ok: true,
            comandas
        });

    } catch (error) {
        console.error(
            'Error al consultar comandas:',
            error
        );

        return res.status(500).json({
            ok: false,
            error: 'No se pudieron cargar las comandas.'
        });
    }
};

// ==========================================
// 4. ACTUALIZAR ESTADO DE PREPARACIÓN
// SOLO COCINA
// ==========================================

exports.cambiarEstado = async (req, res) => {
    // Validar rol en el servidor.
    if (req.usuario?.rol !== 'cocina') {
        return res.status(403).json({
            ok: false,
            error:
                'Solo cocina puede iniciar o finalizar ' +
                'la preparación de platillos.'
        });
    }

    const detalleId = Number(req.params.id);
    const nuevoEstado = req.body?.estado;

    if (!idValido(detalleId)) {
        return res.status(400).json({
            ok: false,
            error: 'El ID del platillo es inválido.'
        });
    }

    // Únicamente se permiten estas dos transiciones.
    // El estado "entregado" corresponde al repartidor.
    const transiciones = {
        preparando: {
            anterior: 'pendiente',
            columnaFecha: 'inicio_preparacion'
        },

        listo: {
            anterior: 'preparando',
            columnaFecha: 'listo_en'
        }
    };

    const transicion = transiciones[nuevoEstado];

    if (!transicion) {
        return res.status(400).json({
            ok: false,
            error:
                'Transición no permitida. Cocina solamente ' +
                'puede iniciar preparación o marcar listo.'
        });
    }

    try {
        // UPDATE condicional para evitar que dos
        // cocineros cambien el estado simultáneamente.
        const [resultado] = await conexion.promise().query(
            `UPDATE orden_detalles d
             INNER JOIN ordenes o
                ON o.id = d.orden_id

             SET
                d.estado_preparacion = ?,
                d.${transicion.columnaFecha} = NOW()

             WHERE d.id = ?
               AND d.estado_preparacion = ?
               AND o.estado_pago = 'pagado'`,
            [
                nuevoEstado,
                detalleId,
                transicion.anterior
            ]
        );

        if (resultado.affectedRows === 0) {
            return res.status(409).json({
                ok: false,
                error:
                    'El estado del platillo cambió o la orden ' +
                    'ya no está disponible. Actualiza la pantalla.'
            });
        }

        return res.json({
            ok: true,
            detalle_id: detalleId,
            estado: nuevoEstado
        });

    } catch (error) {
        console.error(
            'Error al cambiar estado:',
            error
        );

        return res.status(500).json({
            ok: false,
            error: 'No se pudo actualizar el platillo.'
        });
    }
};

// ==========================================
// 5. CANCELAR UN PLATILLO PENDIENTE
// SOLO ADMINISTRADOR
// SE CONSERVA POR COMPATIBILIDAD
// ==========================================

exports.cancelarDetalle = async (req, res) => {
    if (req.usuario?.rol !== 'admin') {
        return res.status(403).json({
            ok: false,
            error: 'Solo un administrador puede cancelar platillos.'
        });
    }

    const detalleId = Number(req.params.id);

    if (!idValido(detalleId)) {
        return res.status(400).json({
            ok: false,
            error: 'ID de platillo inválido.'
        });
    }

    try {
        const [resultado] = await conexion.promise().query(
            `UPDATE orden_detalles d
             INNER JOIN ordenes o
                ON o.id = d.orden_id

             SET d.estado_preparacion = 'cancelado'

             WHERE d.id = ?
               AND d.estado_preparacion = 'pendiente'
               AND o.estado_pago = 'pagado'`,
            [detalleId]
        );

        if (resultado.affectedRows === 0) {
            return res.status(409).json({
                ok: false,
                error:
                    'No se puede cancelar: el platillo ya empezó ' +
                    'a prepararse, cambió de estado o no existe.'
            });
        }

        return res.json({
            ok: true,
            detalle_id: detalleId,
            estado: 'cancelado'
        });

    } catch (error) {
        console.error(
            'Error al cancelar platillo:',
            error
        );

        return res.status(500).json({
            ok: false,
            error: 'No se pudo cancelar el platillo.'
        });
    }
};

// ==========================================
// 6. CANCELAR ORDEN COMPLETA
// SOLO ADMIN Y SOLO ANTES DE PREPARAR
// ==========================================

exports.cancelarOrden = async (req, res) => {
    if (req.usuario?.rol !== 'admin') {
        return res.status(403).json({
            ok: false,
            error: 'Solo un administrador puede cancelar órdenes.'
        });
    }

    const ordenId = Number(req.params.id);

    if (!idValido(ordenId)) {
        return res.status(400).json({
            ok: false,
            error: 'ID de orden inválido.'
        });
    }

    let connection;

    try {
        connection = await conexion.promise().getConnection();
        await connection.beginTransaction();

        // Bloquear la orden durante la operación.
        const [ordenes] = await connection.query(`
            SELECT id
            FROM ordenes
            WHERE id = ?
              AND estado_pago = 'pagado'
            FOR UPDATE
        `, [ordenId]);

        if (!ordenes.length) {
            await connection.rollback();

            return res.status(404).json({
                ok: false,
                error: 'Orden pagada no encontrada.'
            });
        }

        // Revisar TODOS los platillos de la orden.
        const [detalles] = await connection.query(`
            SELECT id, estado_preparacion
            FROM orden_detalles
            WHERE orden_id = ?
            FOR UPDATE
        `, [ordenId]);

        const pendientes = detalles.filter(
            d => d.estado_preparacion === 'pendiente'
        );

        const iniciados = detalles.some(
            d => !['pendiente', 'cancelado'].includes(
                d.estado_preparacion
            )
        );

        if (
            detalles.length === 0 ||
            pendientes.length === 0 ||
            iniciados
        ) {
            await connection.rollback();

            return res.status(409).json({
                ok: false,
                error:
                    'No se puede cancelar la orden porque alguno ' +
                    'de sus platillos ya empezó a prepararse, ' +
                    'está listo o fue entregado.'
            });
        }

        const [resultado] = await connection.query(`
            UPDATE orden_detalles
            SET estado_preparacion = 'cancelado'
            WHERE orden_id = ?
              AND estado_preparacion = 'pendiente'
        `, [ordenId]);

        if (resultado.affectedRows !== pendientes.length) {
            throw new Error(
                'No se cancelaron todos los detalles esperados.'
            );
        }

        await connection.commit();

        return res.json({
            ok: true,
            orden_id: ordenId,
            estado: 'cancelado',
            platillos_cancelados: resultado.affectedRows
        });

    } catch (error) {
        if (connection) {
            try {
                await connection.rollback();
            } catch (e) {
                console.error(e);
            }
        }

        console.error(
            'Error al cancelar orden:',
            error
        );

        return res.status(500).json({
            ok: false,
            error: 'No se pudo cancelar la orden.'
        });

    } finally {
        if (connection) {
            connection.release();
        }
    }
};

// ==========================================
// 7. MOSTRAR PANTALLA DEL REPARTIDOR
// ==========================================

exports.getRepartidor = (req, res) => {
    if (req.usuario?.rol !== 'repartidor') {
        return res.redirect('/');
    }

    res.render('repartidor', {
        usuario: req.usuario
    });
};

// ==========================================
// 8. CONSULTAR ÓRDENES LISTAS PARA ENTREGA
// SOLO REPARTIDOR
// ==========================================

exports.getEntregas = async (req, res) => {
    if (!esRepartidor(req, res)) return;

    try {
        res.set('Cache-Control', 'no-store');

        // Una orden aparece únicamente cuando TODOS
        // sus platillos no cancelados están listos.
        const [ordenes] = await conexion.promise().query(`
            SELECT
                o.id AS orden_id,
                o.cliente_nombre,
                o.tipo_servicio,
                m.numero AS numero_mesa,

                DATE_FORMAT(
                    o.fecha, '%d/%m/%Y %H:%i'
                ) AS fecha_orden

            FROM ordenes o
            LEFT JOIN mesas m
                ON m.id = o.mesa_id

            WHERE o.estado_pago = 'pagado'

              AND EXISTS (
                  SELECT 1
                  FROM orden_detalles d1
                  WHERE d1.orden_id = o.id
                    AND d1.estado_preparacion = 'listo'
              )

              AND NOT EXISTS (
                  SELECT 1
                  FROM orden_detalles d2
                  WHERE d2.orden_id = o.id
                    AND d2.estado_preparacion NOT IN (
                        'listo',
                        'cancelado'
                    )
              )

            ORDER BY o.fecha ASC, o.id ASC
            LIMIT 100
        `);

        const ids = ordenes.map(
            orden => Number(orden.orden_id)
        );

        const detallesPorOrden = new Map();

        if (ids.length > 0) {
            const marcadores = ids.map(
                () => '?'
            ).join(',');

            const [detalles] = await conexion.promise().query(
                `SELECT
                    id AS detalle_id,
                    orden_id,
                    producto_nombre,
                    cantidad

                 FROM orden_detalles

                 WHERE orden_id IN (${marcadores})
                   AND estado_preparacion = 'listo'

                 ORDER BY orden_id ASC, id ASC`,
                ids
            );

            for (const detalle of detalles) {
                const id = Number(detalle.orden_id);

                if (!detallesPorOrden.has(id)) {
                    detallesPorOrden.set(id, []);
                }

                detallesPorOrden.get(id).push({
                    detalle_id: detalle.detalle_id,
                    producto_nombre: detalle.producto_nombre,
                    cantidad: detalle.cantidad
                });
            }
        }

        const entregas = ordenes.map(orden => ({
            ...orden,
            productos:
                detallesPorOrden.get(Number(orden.orden_id)) || []
        }));

        return res.json({
            ok: true,
            entregas
        });

    } catch (error) {
        console.error(
            'Error al consultar entregas:',
            error
        );

        return res.status(500).json({
            ok: false,
            error: 'No se pudieron consultar los pedidos listos.'
        });
    }
};

// ==========================================
// 9. ENTREGAR UNA ORDEN COMPLETA
// SOLO REPARTIDOR
// ==========================================

exports.entregarOrden = async (req, res) => {
    if (!esRepartidor(req, res)) return;

    const ordenId = Number(req.params.id);

    if (!idValido(ordenId)) {
        return res.status(400).json({
            ok: false,
            error: 'ID de orden inválido.'
        });
    }

    let connection;

    try {
        connection = await conexion.promise().getConnection();
        await connection.beginTransaction();

        const [ordenes] = await connection.query(`
            SELECT id
            FROM ordenes
            WHERE id = ?
              AND estado_pago = 'pagado'
            FOR UPDATE
        `, [ordenId]);

        if (!ordenes.length) {
            await connection.rollback();

            return res.status(404).json({
                ok: false,
                error: 'Orden no encontrada.'
            });
        }

        const [detalles] = await connection.query(`
            SELECT id, estado_preparacion
            FROM orden_detalles
            WHERE orden_id = ?
            FOR UPDATE
        `, [ordenId]);

        const entregables = detalles.filter(
            d => d.estado_preparacion !== 'cancelado'
        );

        // Rechazar si queda un platillo sin terminar,
        // si ya se entregó, o si no hay nada para entregar.
        if (
            entregables.length === 0 ||
            entregables.some(
                d => d.estado_preparacion !== 'listo'
            )
        ) {
            await connection.rollback();

            return res.status(409).json({
                ok: false,
                error:
                    'La orden todavía no está completamente lista ' +
                    'o ya fue entregada. Actualiza la pantalla.'
            });
        }

        const [resultado] = await connection.query(`
            UPDATE orden_detalles
            SET
                estado_preparacion = 'entregado',
                entregado_en = NOW()
            WHERE orden_id = ?
              AND estado_preparacion = 'listo'
        `, [ordenId]);

        if (resultado.affectedRows !== entregables.length) {
            throw new Error(
                'La cantidad de platillos entregados no coincide.'
            );
        }

        await connection.commit();

        return res.json({
            ok: true,
            orden_id: ordenId,
            estado: 'entregado',
            productos_entregados: resultado.affectedRows
        });

    } catch (error) {
        if (connection) {
            try {
                await connection.rollback();
            } catch (e) {
                console.error(e);
            }
        }

        console.error(
            'Error al entregar orden:',
            error
        );

        return res.status(500).json({
            ok: false,
            error: 'No se pudo marcar la orden como entregada.'
        });

    } finally {
        if (connection) {
            connection.release();
        }
    }
};
