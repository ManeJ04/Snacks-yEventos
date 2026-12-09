const conexion = require('../database/db');

// FUNCIONES AUXILIARES

function permitido(req, res, roles) {
    if (!roles.includes(req.usuario?.rol)) {
        res.status(403).json({
            ok: false,
            error: 'No tienes permiso para esta operación.'
        });
        return false;
    }
    return true;
}

function idValido(valor) {
    return Number.isSafeInteger(Number(valor)) && Number(valor) > 0;
}

function errorDatos(mensaje, status = 409) {
    const error = new Error(mensaje);
    error.status = status;
    return error;
}

function responderError(res, error, mensaje) {
    console.error(mensaje, error);
    return res.status(error.status || 500).json({
        ok: false,
        error: error.status ? error.message : mensaje
    });
}

function obtenerOrigen(req) {
    const origen = req.body?.origen ?? 'venta';

    if (!['venta', 'evento'].includes(origen)) {
        throw errorDatos('Origen del pedido inválido.', 400);
    }

    return origen;
}

async function transaccion(operacion) {
    const db = await conexion.promise().getConnection();

    try {
        await db.beginTransaction();
        const resultado = await operacion(db);
        await db.commit();
        return resultado;
    } catch (error) {
        await db.rollback().catch(console.error);
        throw error;
    } finally {
        db.release();
    }
}

// CONSULTAR INGREDIENTES GUARDADOS

async function agregarIngredientes(db, detalles, evento = false) {
    if (!detalles.length) return [];

    const tabla = evento
        ? 'reservacion_evento_ingredientes'
        : 'orden_detalle_ingredientes';

    const campo = evento ? 'alimento_id' : 'detalle_id';
    const ids = detalles.map(d => d.detalle_id);
    const marcadores = ids.map(() => '?').join(',');

    const [ingredientes] = await db.query(`
        SELECT ${campo} AS detalle_id,
               ingrediente_nombre AS nombre,
               accion, cantidad
        FROM ${tabla}
        WHERE ${campo} IN (${marcadores})
        ORDER BY id
    `, ids);

    const mapa = new Map();

    for (const ing of ingredientes) {
        const id = Number(ing.detalle_id);

        if (!mapa.has(id)) mapa.set(id, []);

        mapa.get(id).push({
            nombre: ing.nombre,
            accion: ing.accion,
            cantidad: ing.cantidad
        });
    }

    return detalles.map(d => ({
        ...d,
        origen: evento ? 'evento' : 'venta',
        ingredientes: mapa.get(Number(d.detalle_id)) || []
    }));
}

// ==========================================
// 1. PANTALLAS DE COCINA Y ADMINISTRACIÓN
// ==========================================

exports.getCocina = (req, res) => {
    if (req.usuario?.rol === 'admin') {
        return res.redirect('/admin/ordenes');
    }

    if (req.usuario?.rol !== 'cocina') {
        return res.redirect('/');
    }

    return res.render('cocina', { usuario: req.usuario });
};

exports.getAdminOrdenes = (req, res) => {
    if (req.usuario?.rol !== 'admin') {
        return res.redirect('/');
    }

    return res.render('cocina', { usuario: req.usuario });
};

// ==========================================
// 2. CONSULTAR COMANDAS
// ==========================================

exports.getComandas = async (req, res) => {
    if (!permitido(req, res, ['admin', 'cocina'])) return;

    try {
        const db = conexion.promise();

        // PEDIDOS NORMALES DEL RESTAURANTE

        const [detalles] = await db.query(`
            SELECT
                d.id AS detalle_id,
                d.orden_id,
                d.producto_nombre,
                d.cantidad,
                d.estado_preparacion,
                o.cliente_nombre,
                o.tipo_servicio,
                m.numero AS numero_mesa,
                DATE_FORMAT(o.fecha, '%d/%m/%Y %H:%i') AS fecha_orden,

                CASE
                    WHEN EXISTS (
                        SELECT 1 FROM orden_detalles dp
                        WHERE dp.orden_id = d.orden_id
                          AND dp.estado_preparacion = 'pendiente'
                    )
                    AND NOT EXISTS (
                        SELECT 1 FROM orden_detalles da
                        WHERE da.orden_id = d.orden_id
                          AND da.estado_preparacion IN
                              ('preparando', 'listo', 'entregado')
                    )
                    THEN 1 ELSE 0
                END AS puede_cancelar_orden

            FROM orden_detalles d
            INNER JOIN ordenes o ON o.id = d.orden_id
            LEFT JOIN mesas m ON m.id = o.mesa_id

            WHERE o.estado_pago = 'pagado'
              AND d.estado_preparacion IN
                  ('pendiente', 'preparando', 'listo')

            ORDER BY o.fecha, o.id, d.id
            LIMIT 300
        `);

        // ALIMENTOS DE EVENTOS

        const [eventos] = await db.query(`
            SELECT
                a.id AS detalle_id,
                r.id AS orden_id,
                r.id AS reservacion_id,
                a.producto_nombre,
                a.cantidad,
                a.estado_preparacion,
                r.cliente_nombre,
                'evento' AS tipo_servicio,
                s.nombre AS salon_nombre,
                s.imagen AS salon_imagen,
                r.observaciones,
                0 AS puede_cancelar_orden,

                DATE_FORMAT(r.inicio, '%d/%m/%Y %H:%i')
                    AS fecha_orden,

                DATE_FORMAT(r.hora_entrega_alimentos, '%d/%m/%Y %H:%i')
                    AS entrega_programada

            FROM reservacion_evento_alimentos a
            INNER JOIN reservaciones_evento r
                ON r.id = a.reservacion_id
            INNER JOIN salones_evento s ON s.id = r.salon_id

            WHERE r.estado IN ('confirmada', 'en_curso')
              AND a.estado_preparacion IN
                  ('pendiente', 'preparando', 'listo')

            ORDER BY r.hora_entrega_alimentos, r.id, a.id
            LIMIT 300
        `);

        const comandas = await agregarIngredientes(db, detalles);
        const comandasEvento = await agregarIngredientes(db, eventos, true);

        res.set('Cache-Control', 'no-store');

        return res.json({
            ok: true,
            comandas,
            comandasEvento
        });

    } catch (error) {
        return responderError(res, error, 'No se pudieron cargar las comandas.');
    }
};

// ==========================================
// 3. CAMBIAR ESTADO DE PREPARACIÓN
// ==========================================

exports.cambiarEstado = async (req, res) => {
    if (!permitido(req, res, ['cocina'])) return;

    const id = Number(req.params.id);
    const estado = req.body?.estado;

    if (!idValido(id) || !['preparando', 'listo'].includes(estado)) {
        return res.status(400).json({
            ok: false,
            error: 'Platillo o transición inválida.'
        });
    }

    const anterior = estado === 'preparando' ? 'pendiente' : 'preparando';
    const fecha = estado === 'preparando' ? 'inicio_preparacion' : 'listo_en';

    try {
        const origen = obtenerOrigen(req);
        const evento = origen === 'evento';
        const db = conexion.promise();

        const consulta = evento
            ? `
                UPDATE reservacion_evento_alimentos a
                INNER JOIN reservaciones_evento r
                    ON r.id = a.reservacion_id
                SET a.estado_preparacion = ?,
                    a.${fecha} = NOW()
                WHERE a.id = ?
                  AND a.estado_preparacion = ?
                  AND r.estado IN ('confirmada', 'en_curso')
            `
            : `
                UPDATE orden_detalles d
                INNER JOIN ordenes o ON o.id = d.orden_id
                SET d.estado_preparacion = ?,
                    d.${fecha} = NOW()
                WHERE d.id = ?
                  AND d.estado_preparacion = ?
                  AND o.estado_pago = 'pagado'
            `;

        const [resultado] = await db.query(consulta, [
            estado, id, anterior
        ]);

        if (resultado.affectedRows !== 1) {
            throw errorDatos('El platillo cambió de estado o ya no está disponible.');
        }

        return res.json({
            ok: true,
            detalle_id: id,
            origen,
            estado
        });

    } catch (error) {
        return responderError(res, error, 'No se pudo actualizar el platillo.');
    }
};

// ==========================================
// 4. CANCELAR PLATILLO NORMAL
// ==========================================

exports.cancelarDetalle = async (req, res) => {
    if (!permitido(req, res, ['admin'])) return;

    const id = Number(req.params.id);

    if (!idValido(id)) {
        return res.status(400).json({
            ok: false,
            error: 'ID inválido.'
        });
    }

    try {
        if (obtenerOrigen(req) !== 'venta') {
            throw errorDatos('Los alimentos de eventos no se cancelan desde cocina.');
        }

        const [resultado] = await conexion.promise().query(`
            UPDATE orden_detalles d
            INNER JOIN ordenes o ON o.id = d.orden_id
            SET d.estado_preparacion = 'cancelado'
            WHERE d.id = ?
              AND d.estado_preparacion = 'pendiente'
              AND o.estado_pago = 'pagado'
        `, [id]);

        if (resultado.affectedRows !== 1) {
            throw errorDatos('El platillo ya no puede cancelarse.');
        }

        return res.json({
            ok: true,
            detalle_id: id,
            estado: 'cancelado'
        });

    } catch (error) {
        return responderError(res, error, 'No se pudo cancelar el platillo.');
    }
};

// ==========================================
// 5. CANCELAR ORDEN NORMAL COMPLETA
// ==========================================

exports.cancelarOrden = async (req, res) => {
    if (!permitido(req, res, ['admin'])) return;

    const id = Number(req.params.id);

    if (!idValido(id)) {
        return res.status(400).json({
            ok: false,
            error: 'ID de orden inválido.'
        });
    }

    try {
        if (obtenerOrigen(req) !== 'venta') {
            throw errorDatos('Los paquetes de eventos no se cancelan desde cocina.');
        }

        const cantidad = await transaccion(async db => {
            const [ordenes] = await db.query(`
                SELECT id FROM ordenes
                WHERE id = ? AND estado_pago = 'pagado'
                FOR UPDATE
            `, [id]);

            if (!ordenes.length) {
                throw errorDatos('Orden pagada no encontrada.', 404);
            }

            const [detalles] = await db.query(`
                SELECT id, estado_preparacion
                FROM orden_detalles
                WHERE orden_id = ?
                FOR UPDATE
            `, [id]);

            const pendientes = detalles.filter(d =>
                d.estado_preparacion === 'pendiente'
            );

            if (
                !pendientes.length ||
                detalles.some(d =>
                    !['pendiente', 'cancelado'].includes(d.estado_preparacion)
                )
            ) {
                throw errorDatos('No puedes cancelar una orden que ya empezó a prepararse.');
            }

            const [resultado] = await db.query(`
                UPDATE orden_detalles
                SET estado_preparacion = 'cancelado'
                WHERE orden_id = ?
                  AND estado_preparacion = 'pendiente'
            `, [id]);

            if (resultado.affectedRows !== pendientes.length) {
                throw errorDatos('La orden cambió de estado.');
            }

            return resultado.affectedRows;
        });

        return res.json({
            ok: true,
            orden_id: id,
            estado: 'cancelado',
            platillos_cancelados: cantidad
        });

    } catch (error) {
        return responderError(res, error, 'No se pudo cancelar la orden.');
    }
};

// ==========================================
// 6. PANTALLA DEL REPARTIDOR
// ==========================================

exports.getRepartidor = (req, res) => {
    if (req.usuario?.rol !== 'repartidor') {
        return res.redirect('/');
    }

    return res.render('repartidor', { usuario: req.usuario });
};

// CONSULTAR PRODUCTOS LISTOS DE CADA PEDIDO

async function agregarProductosListos(db, ordenes, evento = false) {
    if (!ordenes.length) return [];

    const tabla = evento
        ? 'reservacion_evento_alimentos'
        : 'orden_detalles';

    const campo = evento ? 'reservacion_id' : 'orden_id';
    const ids = ordenes.map(o => Number(o.orden_id));
    const marcadores = ids.map(() => '?').join(',');

    const [detalles] = await db.query(`
        SELECT id AS detalle_id,
               ${campo} AS orden_id,
               producto_nombre, cantidad
        FROM ${tabla}
        WHERE ${campo} IN (${marcadores})
          AND estado_preparacion = 'listo'
        ORDER BY ${campo}, id
    `, ids);

    const productos = await agregarIngredientes(db, detalles, evento);

    return ordenes.map(o => ({
        ...o,
        origen: evento ? 'evento' : 'venta',
        productos: productos.filter(p =>
            Number(p.orden_id) === Number(o.orden_id)
        )
    })).filter(o => o.productos.length > 0);
}

// ==========================================
// 7. CONSULTAR PEDIDOS LISTOS
// ==========================================

exports.getEntregas = async (req, res) => {
    if (!permitido(req, res, ['repartidor'])) return;

    try {
        const db = conexion.promise();

        const [ordenes] = await db.query(`
            SELECT
                o.id AS orden_id,
                o.cliente_nombre,
                o.tipo_servicio,
                m.numero AS numero_mesa,
                DATE_FORMAT(o.fecha, '%d/%m/%Y %H:%i') AS fecha_orden

            FROM ordenes o
            LEFT JOIN mesas m ON m.id = o.mesa_id

            WHERE o.estado_pago = 'pagado'

              AND EXISTS (
                  SELECT 1 FROM orden_detalles d
                  WHERE d.orden_id = o.id
                    AND d.estado_preparacion = 'listo'
              )

              AND NOT EXISTS (
                  SELECT 1 FROM orden_detalles d
                  WHERE d.orden_id = o.id
                    AND d.estado_preparacion NOT IN ('listo', 'cancelado')
              )

            ORDER BY o.fecha, o.id
            LIMIT 100
        `);

        // EVENTOS CON TODOS SUS ALIMENTOS LISTOS
        // NO SE EXIGE QUE LLEGUE LA HORA PROGRAMADA

        const [eventos] = await db.query(`
            SELECT
                r.id AS orden_id,
                r.id AS reservacion_id,
                r.cliente_nombre,
                'evento' AS tipo_servicio,
                s.nombre AS salon_nombre,
                s.imagen AS salon_imagen,

                DATE_FORMAT(r.inicio, '%d/%m/%Y %H:%i')
                    AS fecha_orden,

                DATE_FORMAT(r.hora_entrega_alimentos, '%d/%m/%Y %H:%i')
                    AS entrega_programada

            FROM reservaciones_evento r
            INNER JOIN salones_evento s ON s.id = r.salon_id

            WHERE r.estado = 'en_curso'

              AND EXISTS (
                  SELECT 1 FROM reservacion_evento_alimentos a
                  WHERE a.reservacion_id = r.id
                    AND a.estado_preparacion = 'listo'
              )

              AND NOT EXISTS (
                  SELECT 1 FROM reservacion_evento_alimentos a
                  WHERE a.reservacion_id = r.id
                    AND a.estado_preparacion NOT IN ('listo', 'cancelado')
              )

            ORDER BY r.hora_entrega_alimentos, r.id
            LIMIT 100
        `);

        const entregas = await agregarProductosListos(db, ordenes);
        const entregasEvento = await agregarProductosListos(db, eventos, true);

        res.set('Cache-Control', 'no-store');

        return res.json({
            ok: true,
            entregas,
            entregasEvento
        });

    } catch (error) {
        return responderError(res, error, 'No se pudieron consultar las entregas.');
    }
};

// ==========================================
// 8. CONFIRMAR ENTREGA
// ==========================================

exports.entregarOrden = async (req, res) => {
    if (!permitido(req, res, ['repartidor'])) return;

    const id = Number(req.params.id);

    if (!idValido(id)) {
        return res.status(400).json({
            ok: false,
            error: 'ID inválido.'
        });
    }

    try {
        const origen = obtenerOrigen(req);
        const evento = origen === 'evento';

        const tabla = evento
            ? 'reservacion_evento_alimentos'
            : 'orden_detalles';

        const campo = evento ? 'reservacion_id' : 'orden_id';

        const cantidad = await transaccion(async db => {
            const consulta = evento
                ? `
                    SELECT id FROM reservaciones_evento
                    WHERE id = ? AND estado = 'en_curso'
                    FOR UPDATE
                `
                : `
                    SELECT id FROM ordenes
                    WHERE id = ? AND estado_pago = 'pagado'
                    FOR UPDATE
                `;

            const [ordenes] = await db.query(consulta, [id]);

            if (!ordenes.length) {
                throw errorDatos('El pedido no está disponible.', 404);
            }

            const [detalles] = await db.query(`
                SELECT id, estado_preparacion
                FROM ${tabla}
                WHERE ${campo} = ?
                FOR UPDATE
            `, [id]);

            const entregables = detalles.filter(d =>
                d.estado_preparacion !== 'cancelado'
            );

            if (
                !entregables.length ||
                entregables.some(d => d.estado_preparacion !== 'listo')
            ) {
                throw errorDatos('El pedido no está completamente listo o ya fue entregado.');
            }

            const [resultado] = await db.query(`
                UPDATE ${tabla}
                SET estado_preparacion = 'entregado',
                    entregado_en = NOW()
                WHERE ${campo} = ?
                  AND estado_preparacion = 'listo'
            `, [id]);

            if (resultado.affectedRows !== entregables.length) {
                throw errorDatos('La cantidad entregada no coincide.');
            }

            return resultado.affectedRows;
        });

        return res.json({
            ok: true,
            origen,
            orden_id: id,
            estado: 'entregado',
            productos_entregados: cantidad
        });

    } catch (error) {
        return responderError(res, error, 'No se pudo registrar la entrega.');
    }
};