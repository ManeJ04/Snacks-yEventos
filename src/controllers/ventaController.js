
const conexion = require('../database/db');
const PDFKit = require('pdfkit');
const PDFDocument = PDFKit.PDFDocument || PDFKit;
const fs = require('fs');
const path = require('path');

const METODOS_PAGO = ['efectivo', 'tarjeta', 'transferencia'];
const TIPOS_SERVICIO = ['comer_aqui', 'para_llevar'];
const MAX_DINERO = 9999999999;

// ==========================================
// FUNCIONES AUXILIARES
// ==========================================

function errorVenta(mensaje, status = 400) {
    const error = new Error(mensaje);
    error.status = status;
    return error;
}

function esIdValido(valor) {
    const numero = Number(valor);
    return Number.isSafeInteger(numero) && numero > 0;
}

function aCentavos(valor) {
    const texto = String(valor ?? '').trim();
    const partes = /^(\d{1,8})(?:\.(\d{1,2}))?$/.exec(texto);

    if (!partes) return null;

    const entero = Number(partes[1]);
    const decimales = Number(
        (partes[2] || '').padEnd(2, '0')
    );

    return entero * 100 + decimales;
}

function aPesos(centavos) {
    return (centavos / 100).toFixed(2);
}

function validarArticulos(articulos) {
    if (
        !Array.isArray(articulos) ||
        articulos.length === 0 ||
        articulos.length > 40
    ) {
        throw errorVenta(
            'La orden debe tener entre 1 y 40 artículos.'
        );
    }

    return articulos.map(articulo => {
        if (
            !articulo ||
            !esIdValido(articulo.producto_id)
        ) {
            throw errorVenta('Hay un producto inválido.');
        }

        const cantidad = Number(articulo.cantidad);

        if (
            !Number.isSafeInteger(cantidad) ||
            cantidad < 1 ||
            cantidad > 20
        ) {
            throw errorVenta(
                'Cantidad de producto inválida.'
            );
        }

        if (
            !Array.isArray(articulo.quitados) ||
            !Array.isArray(articulo.extras)
        ) {
            throw errorVenta(
                'La personalización es inválida.'
            );
        }

        const listaSabores = articulo.sabores ?? [];
        const listaAderezos = articulo.aderezos ?? [];

        if (
            !Array.isArray(listaSabores) ||
            !Array.isArray(listaAderezos) ||
            listaAderezos.length > 50 ||
            articulo.quitados.length > 50 ||
            articulo.extras.length > 50 ||
            listaSabores.length > 2
        ) {
            throw errorVenta(
                'Demasiados ingredientes o sabores.'
            );
        }

        const quitados = articulo.quitados.map(i => {
            const id = Number(i?.id);

            if (!esIdValido(id)) {
                throw errorVenta(
                    'Ingrediente retirado inválido.'
                );
            }

            return id;
        });

        const extras = articulo.extras.map(i => {
            const id = Number(i?.id);
            const unidades = Number(i?.cantidad);

            if (
                !esIdValido(id) ||
                !Number.isSafeInteger(unidades) ||
                unidades < 1 ||
                unidades > 20
            ) {
                throw errorVenta(
                    'Ingrediente extra inválido.'
                );
            }

            return {
                id,
                cantidad: unidades
            };
        });

        const sabores = listaSabores.map(i => {
            const id = Number(i?.id);

            if (!esIdValido(id)) {
                throw errorVenta('Sabor inválido.');
            }

            return id;
        });

        const aderezos = listaAderezos.map(i => {
            const id = Number(i?.id);

            if (!esIdValido(id)) {
                throw errorVenta('Aderezo inválido.');
            }

            return id;
        });

        if (
            new Set(aderezos).size !== aderezos.length ||
            aderezos.some(id =>
                sabores.includes(id) ||
                extras.some(e => e.id === id)
            )
        ) {
            throw errorVenta(
                'Aderezos repetidos o enviados también como extras/sabores.'
            );
        }

        if (
            new Set(quitados).size !== quitados.length ||
            new Set(extras.map(i => i.id)).size !== extras.length ||
            new Set(sabores).size !== sabores.length
        ) {
            throw errorVenta(
                'No puedes repetir ingredientes o sabores.'
            );
        }

        return {
            producto_id: Number(articulo.producto_id),
            cantidad,
            quitados,
            extras,
            sabores,
            aderezos
        };
    });
}

// ==========================================
// MOSTRAR PUNTO DE VENTA
// ==========================================

exports.getNuevaOrden = async (req, res) => {
    if (!['admin', 'cajero'].includes(req.usuario?.rol)) {
        return res.redirect('/');
    }

    try {
        const db = conexion.promise();

        const [productos] = await db.query(`
            SELECT
                p.id,
                p.nombre,
                p.precio,
                p.categoria,
                p.tipo_producto_id,
                p.imagen,
                t.max_sabores
            FROM productos p
            INNER JOIN tipos_producto t
                ON t.id = p.tipo_producto_id
            WHERE p.activo = 1
              AND t.activo = 1
              AND t.categoria = p.categoria
            ORDER BY p.categoria, p.nombre
        `);

        const [ingredientes] = await db.query(`
            SELECT
                id,
                nombre,
                categoria,
                precio_extra,
                imagen,
                permite_extra,
                max_extra,
                es_sabor,
                es_aderezo
            FROM ingredientes
            WHERE activo = 1
            ORDER BY categoria, nombre
        `);

        const [compatibilidades] = await db.query(`
            SELECT ingrediente_id, tipo_producto_id
            FROM ingrediente_tipo_producto
        `);

        const tiposPorIngrediente = {};

        for (const relacion of compatibilidades) {
            (tiposPorIngrediente[relacion.ingrediente_id] ||= [])
                .push(Number(relacion.tipo_producto_id));
        }

        for (const ingrediente of ingredientes) {
            ingrediente.tipos =
                tiposPorIngrediente[ingrediente.id] || [];
        }

        const [recetas] = await db.query(`
            SELECT
                pi.producto_id,
                pi.ingrediente_id,
                pi.cantidad,
                pi.tipo,
                i.nombre,
                i.activo,
                i.categoria,
                i.es_sabor,
                i.es_aderezo
            FROM producto_ingrediente pi
            INNER JOIN ingredientes i
                ON i.id = pi.ingrediente_id
            ORDER BY pi.producto_id, i.nombre
        `);

        const [mesas] = await db.query(`
            SELECT id, numero
            FROM mesas
            WHERE activa = 1
            ORDER BY numero
        `);

        const catalogo = productos.map(producto => {
            const ingredientesBase = recetas
                .filter(receta =>
                    Number(receta.producto_id) === Number(producto.id) &&
                    Number(receta.activo) === 1 &&
                    Number(receta.es_sabor) !== 1 &&
                    Number(receta.es_aderezo) !== 1 &&
                    receta.categoria === producto.categoria
                )
                .map(receta => ({
                    id: Number(receta.ingrediente_id),
                    nombre: receta.nombre,
                    cantidad: Number(receta.cantidad),
                    tipo: receta.tipo
                }));

            return {
                ...producto,
                ingredientesBase
            };
        });

        return res.render('punto_venta', {
            usuario: req.usuario,
            productos: catalogo,
            ingredientes,
            mesas
        });

    } catch (error) {
        console.error(
            'Error al cargar Punto de Venta:',
            error
        );

        return res.status(500).send(
            'No se pudo cargar el Punto de Venta.'
        );
    }
};

// ==========================================
// REGISTRAR Y COBRAR ORDEN
// ==========================================

exports.crearOrden = async (req, res) => {
    if (!['admin', 'cajero'].includes(req.usuario?.rol)) {
        return res.status(403).json({
            ok: false,
            error: 'No tienes permiso para registrar ventas.'
        });
    }

    let connection;

    try {
        const {
            cliente_nombre,
            tipo_servicio,
            mesa_id,
            metodo_pago,
            efectivo_recibido,
            articulos
        } = req.body;

        const cliente = String(cliente_nombre || '').trim();

        if (!cliente || cliente.length > 100) {
            throw errorVenta(
                'Nombre del cliente inválido.'
            );
        }

        if (!TIPOS_SERVICIO.includes(tipo_servicio)) {
            throw errorVenta(
                'Tipo de servicio inválido.'
            );
        }

        if (!METODOS_PAGO.includes(metodo_pago)) {
            throw errorVenta(
                'Método de pago inválido.'
            );
        }

        let mesaId = null;

        if (tipo_servicio === 'comer_aqui') {
            if (!esIdValido(mesa_id)) {
                throw errorVenta(
                    'Selecciona una mesa.'
                );
            }

            mesaId = Number(mesa_id);
        }

        const items = validarArticulos(articulos);

        connection = await conexion.promise().getConnection();
        await connection.beginTransaction();

        // Verificar mesa
        if (mesaId !== null) {
            const [mesas] = await connection.query(`
                SELECT id
                FROM mesas
                WHERE id = ? AND activa = 1
                FOR UPDATE
            `, [mesaId]);

            if (mesas.length === 0) {
                throw errorVenta(
                    'La mesa no está disponible.'
                );
            }
        }

        const detalles = [];
        let totalCentavos = 0;

        // Revisar productos desde MySQL
        for (const item of items) {
            const [productos] = await connection.query(`
                SELECT id, nombre, precio, categoria,
                       tipo_producto_id
                FROM productos
                WHERE id = ? AND activo = 1
                FOR UPDATE
            `, [item.producto_id]);

            if (!productos.length) {
                throw errorVenta(
                    'Un producto ya no está disponible.'
                );
            }

            const producto = productos[0];

            const [tipos] = await connection.query(`
                SELECT id, max_sabores
                FROM tipos_producto
                WHERE id = ?
                  AND categoria = ?
                  AND activo = 1
                FOR UPDATE
            `, [
                producto.tipo_producto_id,
                producto.categoria
            ]);

            if (tipos.length !== 1) {
                throw errorVenta(
                    'El producto no tiene un tipo válido.'
                );
            }

            const maxSabores = Number(tipos[0].max_sabores);

            // Refresco: uno.
            // Boneless y alitas: uno o dos.
            if (
                maxSabores === 0 &&
                item.sabores.length > 0
            ) {
                throw errorVenta(
                    `${producto.nombre} no permite sabores.`
                );
            }

            if (
                maxSabores > 0 &&
                (
                    item.sabores.length < 1 ||
                    item.sabores.length > maxSabores
                )
            ) {
                throw errorVenta(
                    `${producto.nombre} permite entre 1 y ` +
                    `${maxSabores} sabores.`
                );
            }

            // Compatibilidad por tipo
            const [compatibles] = await connection.query(`
                SELECT ingrediente_id
                FROM ingrediente_tipo_producto
                WHERE tipo_producto_id = ?
            `, [producto.tipo_producto_id]);

            const permitidos = new Set(
                compatibles.map(i =>
                    Number(i.ingrediente_id)
                )
            );

            const precioBase = aCentavos(producto.precio);

            if (precioBase === null) {
                throw errorVenta(
                    'El precio del producto es inválido.'
                );
            }

            // ==================================
            // RECETA BASE
            // ==================================

            const [receta] = await connection.query(`
                SELECT
                    pi.ingrediente_id AS id,
                    pi.cantidad,
                    pi.tipo,
                    i.nombre,
                    i.categoria,
                    i.activo,
                    i.es_sabor,
                    i.es_aderezo
                FROM producto_ingrediente pi
                INNER JOIN ingredientes i
                    ON i.id = pi.ingrediente_id
                WHERE pi.producto_id = ?
                FOR UPDATE
            `, [producto.id]);

            for (const ing of receta) {
                if (
                    Number(ing.activo) !== 1 ||
                    ing.categoria !== producto.categoria ||
                    !permitidos.has(Number(ing.id))
                ) {
                    throw errorVenta(
                        `La receta de ${producto.nombre} contiene ` +
                        'ingredientes inactivos o incompatibles.'
                    );
                }
            }

            // Sabores y aderezos no son receta base.
            const recetaBase = receta.filter(
                ing =>
                    Number(ing.es_sabor) !== 1 &&
                    Number(ing.es_aderezo) !== 1
            );

            const retirados = new Set(item.quitados);

            for (const id of retirados) {
                const ing = recetaBase.find(
                    ingrediente => Number(ingrediente.id) === id
                );

                if (!ing) {
                    throw errorVenta(
                        'Intentaste retirar un ingrediente no permitido.'
                    );
                }

                if (ing.tipo === 'fijo') {
                    throw errorVenta(
                        `${ing.nombre} es obligatorio.`
                    );
                }
            }

            const ingredientesDetalle = recetaBase.map(ing => ({
                id: Number(ing.id),
                nombre: ing.nombre,
                accion: retirados.has(Number(ing.id))
                    ? 'retirado'
                    : 'incluido',
                cantidad: Number(ing.cantidad),
                precio: 0
            }));

            // ==================================
            // SABORES
            // ==================================

            if (item.sabores.length > 0) {
                const marcadores = item.sabores
                    .map(() => '?')
                    .join(',');

                const [saboresBD] = await connection.query(`
                    SELECT i.id, i.nombre
                    FROM ingredientes i
                    INNER JOIN ingrediente_tipo_producto itp
                        ON itp.ingrediente_id = i.id
                    WHERE i.id IN (${marcadores})
                      AND itp.tipo_producto_id = ?
                      AND i.categoria = ?
                      AND i.activo = 1
                      AND i.es_sabor = 1
                    FOR UPDATE
                `, [
                    ...item.sabores,
                    producto.tipo_producto_id,
                    producto.categoria
                ]);

                if (saboresBD.length !== item.sabores.length) {
                    throw errorVenta(
                        'Uno o más sabores no son compatibles.'
                    );
                }

                for (const saborId of item.sabores) {
                    const sabor = saboresBD.find(
                        i => Number(i.id) === saborId
                    );

                    ingredientesDetalle.push({
                        id: Number(sabor.id),
                        nombre: sabor.nombre,
                        accion: 'incluido',
                        cantidad: 1,
                        precio: 0
                    });
                }
            }

            // ==================================
            // INGREDIENTES EXTRA
            // ==================================

            let precioExtras = 0;

            if (item.extras.length > 0) {
                const ids = item.extras.map(i => i.id);
                const marcadores = ids.map(() => '?').join(',');

                const [extrasBD] = await connection.query(`
                    SELECT
                        id,
                        nombre,
                        categoria,
                        precio_extra,
                        activo,
                        permite_extra,
                        max_extra,
                        es_sabor,
                        es_aderezo
                    FROM ingredientes
                    WHERE id IN (${marcadores})
                    FOR UPDATE
                `, ids);

                if (extrasBD.length !== ids.length) {
                    throw errorVenta(
                        'Uno o más ingredientes extra no existen.'
                    );
                }

                for (const extra of item.extras) {
                    const ing = extrasBD.find(
                        i => Number(i.id) === extra.id
                    );

                    if (
                        !ing ||
                        Number(ing.activo) !== 1 ||
                        ing.categoria !== producto.categoria ||
                        !permitidos.has(Number(ing.id))
                    ) {
                        throw errorVenta(
                            'Ingrediente extra incompatible.'
                        );
                    }

                    if (
                        Number(ing.permite_extra) !== 1 ||
                        Number(ing.es_sabor) === 1 ||
                        Number(ing.es_aderezo) === 1
                    ) {
                        throw errorVenta(
                            `${ing.nombre} no está disponible como extra.`
                        );
                    }

                    if (
                        extra.cantidad >
                        Number(ing.max_extra)
                    ) {
                        throw errorVenta(
                            `Solo se permiten ${ing.max_extra} ` +
                            `porciones extra de ${ing.nombre}.`
                        );
                    }

                    const precioExtra =
                        aCentavos(ing.precio_extra);

                    if (precioExtra === null) {
                        throw errorVenta(
                            'Precio de ingrediente inválido.'
                        );
                    }

                    precioExtras +=
                        precioExtra * extra.cantidad;

                    ingredientesDetalle.push({
                        id: Number(ing.id),
                        nombre: ing.nombre,
                        accion: 'extra',
                        cantidad: extra.cantidad,
                        precio: precioExtra
                    });
                }
            }

            // ==================================
            // ADEREZOS
            // ==================================

            if (item.aderezos.length > 0) {
                const marcadores = item.aderezos
                    .map(() => '?')
                    .join(',');

                const [aderezosBD] = await connection.query(`
                    SELECT i.id, i.nombre, i.precio_extra
                    FROM ingredientes i
                    INNER JOIN ingrediente_tipo_producto itp
                        ON itp.ingrediente_id = i.id
                    WHERE i.id IN (${marcadores})
                      AND itp.tipo_producto_id = ?
                      AND i.categoria = ?
                      AND i.activo = 1
                      AND i.es_aderezo = 1
                      AND i.es_sabor = 0
                    FOR UPDATE
                `, [
                    ...item.aderezos,
                    producto.tipo_producto_id,
                    producto.categoria
                ]);

                if (aderezosBD.length !== item.aderezos.length) {
                    throw errorVenta(
                        'Uno o más aderezos no son compatibles.'
                    );
                }

                for (const id of item.aderezos) {
                    const aderezo = aderezosBD.find(
                        i => Number(i.id) === id
                    );

                    const precioAderezo = aCentavos(
                        aderezo.precio_extra
                    );

                    if (precioAderezo === null) {
                        throw errorVenta(
                            'Precio de aderezo inválido.'
                        );
                    }

                    // Siempre una porción por aderezo.
                    precioExtras += precioAderezo;

                    ingredientesDetalle.push({
                        id,
                        nombre: 'Aderezo: ' + aderezo.nombre,
                        accion: 'extra',
                        cantidad: 1,
                        precio: precioAderezo
                    });
                }
            }

            const subtotal =
                (precioBase + precioExtras) * item.cantidad;

            if (
                !Number.isSafeInteger(subtotal) ||
                subtotal > MAX_DINERO
            ) {
                throw errorVenta(
                    'El importe del producto es demasiado alto.'
                );
            }

            totalCentavos += subtotal;

            if (totalCentavos > MAX_DINERO) {
                throw errorVenta(
                    'El total de la orden supera el límite permitido.'
                );
            }

            detalles.push({
                producto,
                cantidad: item.cantidad,
                precioBase,
                precioExtras,
                subtotal,
                ingredientesDetalle
            });
        }

        if (totalCentavos <= 0) {
            throw errorVenta(
                'El total debe ser mayor que cero.'
            );
        }

        // ==================================
        // VALIDAR PAGO
        // ==================================

        let efectivoCentavos = null;
        let cambioCentavos = 0;

        if (metodo_pago === 'efectivo') {
            efectivoCentavos = aCentavos(efectivo_recibido);

            if (
                efectivoCentavos === null ||
                efectivoCentavos < totalCentavos
            ) {
                throw errorVenta(
                    'El efectivo recibido es insuficiente.'
                );
            }

            cambioCentavos =
                efectivoCentavos - totalCentavos;
        }

        // ==================================
        // GUARDAR ORDEN
        // ==================================

        const [resultadoOrden] = await connection.query(`
            INSERT INTO ordenes
                (cliente_nombre, tipo_servicio, mesa_id, cajero_id,
                 metodo_pago, estado_pago, total,
                 efectivo_recibido, cambio)
            VALUES (?, ?, ?, ?, ?, 'pagado', ?, ?, ?)
        `, [
            cliente,
            tipo_servicio,
            mesaId,
            req.usuario.id,
            metodo_pago,
            aPesos(totalCentavos),
            efectivoCentavos === null
                ? null
                : aPesos(efectivoCentavos),
            aPesos(cambioCentavos)
        ]);

        const ordenId = resultadoOrden.insertId;

        // ==================================
        // GUARDAR DETALLES
        // ==================================

        for (const detalle of detalles) {
            const [resultadoDetalle] = await connection.query(`
                INSERT INTO orden_detalles
                    (orden_id, producto_id, producto_nombre,
                     cantidad, precio_unitario, extras_unitario, subtotal)
                VALUES (?, ?, ?, ?, ?, ?, ?)
            `, [
                ordenId,
                detalle.producto.id,
                detalle.producto.nombre,
                detalle.cantidad,
                aPesos(detalle.precioBase),
                aPesos(detalle.precioExtras),
                aPesos(detalle.subtotal)
            ]);

            const detalleId = resultadoDetalle.insertId;

            for (const ing of detalle.ingredientesDetalle) {
                await connection.query(`
                    INSERT INTO orden_detalle_ingredientes
                        (detalle_id, ingrediente_id, ingrediente_nombre,
                         accion, cantidad, precio_unitario)
                    VALUES (?, ?, ?, ?, ?, ?)
                `, [
                    detalleId,
                    ing.id,
                    ing.nombre,
                    ing.accion,
                    ing.cantidad,
                    aPesos(ing.precio)
                ]);
            }
        }

        await connection.commit();

        return res.status(201).json({
            ok: true,
            orden_id: ordenId,
            estado_pago: 'pagado',
            total: aPesos(totalCentavos),
            cambio: aPesos(cambioCentavos)
        });

    } catch (error) {
        if (connection) {
            try {
                await connection.rollback();
            } catch (e) {
                console.error(
                    'Error en rollback:',
                    e
                );
            }
        }

        console.error(
            'Error al registrar venta:',
            error
        );

        return res.status(error.status || 500).json({
            ok: false,
            error: error.status
                ? error.message
                : 'No se pudo registrar la venta.'
        });

    } finally {
        if (connection) connection.release();
    }
};

// ==========================================
// GENERAR TICKET PDF
// ==========================================

exports.generarTicket = async (req, res) => {
    const usuario = req.usuario;
    const ordenId = Number(req.params.id);

    if (!['admin', 'cajero'].includes(usuario?.rol)) {
        return res.status(403).send(
            'Acceso denegado.'
        );
    }

    if (!Number.isSafeInteger(ordenId) || ordenId <= 0) {
        return res.status(400).send(
            'Folio inválido.'
        );
    }

    try {
        const db = conexion.promise();

        const [ordenes] = await db.query(`
            SELECT o.*, m.numero AS numero_mesa
            FROM ordenes o
            LEFT JOIN mesas m
                ON m.id = o.mesa_id
            WHERE o.id = ?
              AND (? = 'admin' OR o.cajero_id = ?)
        `, [
            ordenId,
            usuario.rol,
            usuario.id
        ]);

        if (!ordenes.length) {
            return res.status(404).send(
                'Orden no encontrada.'
            );
        }

        const orden = ordenes[0];

        if (orden.estado_pago !== 'pagado') {
            return res.status(400).send(
                'Solo se generan tickets de órdenes pagadas.'
            );
        }

        const [detalles] = await db.query(`
            SELECT *
            FROM orden_detalles
            WHERE orden_id = ?
            ORDER BY id
        `, [ordenId]);

        const [ingredientes] = await db.query(`
            SELECT odi.*
            FROM orden_detalle_ingredientes odi
            INNER JOIN orden_detalles d
                ON d.id = odi.detalle_id
            WHERE d.orden_id = ?
            ORDER BY odi.detalle_id, odi.id
        `, [ordenId]);

        const dinero = valor =>
            '$' + Number(valor || 0).toFixed(2);

        const ancho = 227;

        const alto = Math.max(
            450,
            290 +
            detalles.length * 80 +
            ingredientes.length * 24
        );

        const doc = new PDFDocument({
            size: [ancho, Math.min(alto, 14000)],
            margin: 14
        });

        res.setHeader(
            'Content-Type',
            'application/pdf'
        );

        res.setHeader(
            'Content-Disposition',
            `inline; filename="ticket-${ordenId}.pdf"`
        );

        doc.pipe(res);

        const logo = path.join(
            __dirname,
            '../public/img/logo.jpg'
        );

        if (fs.existsSync(logo)) {
            doc.image(
                logo,
                (ancho - 52) / 2,
                17,
                { fit: [52, 52] }
            );

            doc.y = 76;
        }

        doc.font('Helvetica-Bold')
            .fontSize(15)
            .text(
                'SNACKS & MORE',
                { align: 'center' }
            );

        doc.font('Helvetica')
            .fontSize(9)
            .text(
                'Ticket de compra',
                { align: 'center' }
            );

        doc.moveDown();

        doc.text(`Folio: #${orden.id}`);

        doc.text(
            'Fecha: ' +
            new Date(orden.fecha).toLocaleString('es-MX', {
                timeZone: 'America/Mexico_City'
            })
        );

        doc.text(
            `Cliente: ${orden.cliente_nombre}`
        );

        if (orden.tipo_servicio === 'comer_aqui') {
            doc.text(
                `Mesa: ${orden.numero_mesa ?? 'No disponible'}`
            );
        } else {
            doc.text('Servicio: PARA LLEVAR');
        }

        doc.moveDown();
        doc.text('----------------------------------------');

        doc.font('Helvetica-Bold')
            .text('DETALLE DEL PEDIDO', {
                align: 'center'
            });

        doc.moveDown(0.5);

        for (const detalle of detalles) {
            doc.font('Helvetica-Bold')
                .fontSize(9)
                .text(
                    `${detalle.cantidad} x ${detalle.producto_nombre}`
                );

            doc.font('Helvetica')
                .fontSize(8)
                .text(
                    `Base: ${dinero(detalle.precio_unitario)}  ` +
                    `Extras: ${dinero(detalle.extras_unitario)} c/u`
                );

            const modificaciones = ingredientes.filter(
                ing => ing.detalle_id === detalle.id
            );

            for (const ing of modificaciones) {
                let descripcion;

                if (ing.accion === 'retirado') {
                    descripcion =
                        `SIN ${ing.ingrediente_nombre}`;

                } else if (ing.accion === 'extra') {
                    descripcion =
                        `+ ${ing.cantidad} ${ing.ingrediente_nombre}` +
                        ` (${dinero(
                            Number(ing.precio_unitario) *
                            ing.cantidad
                        )})`;

                } else {
                    descripcion =
                        `Incluye ${ing.cantidad} ${ing.ingrediente_nombre}`;
                }

                doc.font('Helvetica')
                    .fontSize(8)
                    .text(`  ${descripcion}`);
            }

            doc.font('Helvetica-Bold')
                .fontSize(9)
                .text(
                    `Subtotal: ${dinero(detalle.subtotal)}`,
                    { align: 'right' }
                );

            doc.moveDown(0.7);
        }

        doc.text('----------------------------------------');

        doc.font('Helvetica-Bold')
            .fontSize(12)
            .text(
                `TOTAL: ${dinero(orden.total)}`,
                { align: 'right' }
            );

        doc.moveDown(0.5);

        doc.font('Helvetica')
            .fontSize(9)
            .text(
                `Pago: ${orden.metodo_pago.toUpperCase()}`
            );

        if (orden.metodo_pago === 'efectivo') {
            doc.text(
                `Recibido: ${dinero(orden.efectivo_recibido)}`
            );

            doc.text(
                `Cambio: ${dinero(orden.cambio)}`
            );
        }

        doc.moveDown(1.5);

        doc.font('Helvetica-Bold')
            .fontSize(10)
            .text(
                '¡GRACIAS POR TU COMPRA!',
                { align: 'center' }
            );

        doc.font('Helvetica')
            .fontSize(8)
            .text(
                'Snacks & More',
                { align: 'center' }
            );

        doc.end();

    } catch (error) {
        console.error(
            'Error al generar ticket:',
            error
        );

        if (res.headersSent) {
            return res.end();
        }

        return res.status(500).send(
            'No se pudo generar el ticket.'
        );
    }
};
