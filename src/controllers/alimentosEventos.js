
function errorDatos(mensaje) {
    const error = new Error(mensaje);
    error.status = 400;
    return error;
}

// ==========================================
// CONSULTAR CONTENIDO DEL PAQUETE
// ==========================================

async function obtenerContenidoPaquete(
    db,
    paqueteId,
    bloquear = false
) {
    const bloqueo = bloquear ? ' FOR UPDATE' : '';

    const [productos] = await db.query(`
        SELECT
            p.id,
            p.nombre,
            p.categoria,
            p.imagen,
            p.activo,
            p.tipo_producto_id,
            pp.cantidad,
            t.max_sabores,
            t.activo AS tipo_activo,
            t.categoria AS tipo_categoria

        FROM paquete_evento_productos pp

        INNER JOIN productos p
            ON p.id = pp.producto_id

        LEFT JOIN tipos_producto t
            ON t.id = p.tipo_producto_id

        WHERE pp.paquete_id = ?

        ORDER BY p.id
        ${bloqueo}
    `, [paqueteId]);

    if (productos.length === 0) {
        throw errorDatos(
            'El paquete no tiene productos registrados.'
        );
    }

    for (const producto of productos) {

        if (
            Number(producto.activo) !== 1 ||
            Number(producto.tipo_activo) !== 1 ||
            producto.tipo_categoria !== producto.categoria
        ) {
            throw errorDatos(
                `${producto.nombre} no está disponible.`
            );
        }

        // INGREDIENTES COMPATIBLES

        const [compatibles] = await db.query(`
            SELECT
                i.id,
                i.nombre,
                i.activo,
                i.categoria,
                i.es_sabor,
                i.es_aderezo

            FROM ingredientes i

            INNER JOIN ingrediente_tipo_producto itp
                ON itp.ingrediente_id = i.id

            WHERE itp.tipo_producto_id = ?
            ${bloqueo}
        `, [producto.tipo_producto_id]);

        const permitidos = new Set(
            compatibles.map(i => Number(i.id))
        );

        // RECETA ORIGINAL DEL PRODUCTO

        const [receta] = await db.query(`
            SELECT
                i.id,
                i.nombre,
                i.activo,
                i.categoria,
                i.es_sabor,
                i.es_aderezo,
                pi.tipo,
                pi.cantidad

            FROM producto_ingrediente pi

            INNER JOIN ingredientes i
                ON i.id = pi.ingrediente_id

            WHERE pi.producto_id = ?

            ORDER BY i.nombre
            ${bloqueo}
        `, [producto.id]);

        for (const ingrediente of receta) {

            if (
                Number(ingrediente.activo) !== 1 ||
                ingrediente.categoria !== producto.categoria ||
                !permitidos.has(Number(ingrediente.id))
            ) {
                throw errorDatos(
                    `Revisa los ingredientes de ${producto.nombre}.`
                );
            }

        }

        producto.receta = receta.filter(i =>
            Number(i.es_sabor) !== 1 &&
            Number(i.es_aderezo) !== 1
        );

        // SABORES DISPONIBLES

        producto.sabores = compatibles.filter(i =>
            Number(i.activo) === 1 &&
            Number(i.es_sabor) === 1 &&
            i.categoria === producto.categoria
        );

        producto.max_sabores =
            Number(producto.max_sabores || 0);

        if (
            producto.max_sabores > 0 &&
            producto.sabores.length === 0
        ) {
            throw errorDatos(
                `${producto.nombre} no tiene sabores disponibles.`
            );
        }

    }

    return productos;
}

// ==========================================
// PAQUETES DISPONIBLES PARA CAJA
// ==========================================

async function listarPaquetesParaCaja(db) {

    const [paquetes] = await db.query(`
        SELECT *
        FROM paquetes_evento

        WHERE activo = 1
          AND (
              con_alimentos = 0
              OR precio_alimentos IS NOT NULL
          )

        ORDER BY id
    `);

    const disponibles = [];

    for (const paquete of paquetes) {

        paquete.productos = [];

        if (Number(paquete.con_alimentos) === 1) {

            try {

                paquete.productos =
                    await obtenerContenidoPaquete(
                        db,
                        paquete.id
                    );

            } catch (error) {

                if (error.status === 400) {
                    console.warn(error.message);
                    continue;
                }

                throw error;

            }

        }

        disponibles.push(paquete);

    }

    return disponibles;
}

// ==========================================
// VALIDAR LISTA DE INGREDIENTES
// ==========================================

function validarIds(lista) {

    if (!Array.isArray(lista) || lista.length > 100) {
        throw errorDatos(
            'La personalización contiene datos inválidos.'
        );
    }

    const ids = lista.map(Number);

    if (ids.some(id =>
        !Number.isSafeInteger(id) || id <= 0
    )) {
        throw errorDatos('Ingrediente inválido.');
    }

    if (new Set(ids).size !== ids.length) {
        throw errorDatos('Hay ingredientes repetidos.');
    }

    return ids;
}

// ==========================================
// VALIDAR PERSONALIZACIÓN DEL PAQUETE
// ==========================================

async function prepararAlimentos(
    db,
    paqueteId,
    personalizacion
) {

    const productos = await obtenerContenidoPaquete(
        db,
        paqueteId,
        true
    );

    let grupos;

    try {

        grupos = typeof personalizacion === 'string'
            ? JSON.parse(personalizacion)
            : personalizacion;

    } catch (error) {

        throw errorDatos(
            'No se pudo leer la personalización.'
        );

    }

    if (
        !Array.isArray(grupos) ||
        grupos.length === 0 ||
        grupos.length > 200
    ) {
        throw errorDatos(
            'Personaliza los alimentos del paquete.'
        );
    }

    const cantidades = new Map();
    const detalles = [];

    for (const grupo of grupos) {

        if (!grupo || typeof grupo !== 'object') {
            throw errorDatos('Grupo de alimentos inválido.');
        }

        const productoId = Number(grupo.producto_id);
        const cantidad = Number(grupo.cantidad);

        const producto = productos.find(p =>
            Number(p.id) === productoId
        );

        if (!producto) {

            throw errorDatos(
                'El producto no pertenece al paquete.'
            );

        }

        if (
            !Number.isSafeInteger(cantidad) ||
            cantidad < 1 ||
            cantidad > Number(producto.cantidad)
        ) {
            throw errorDatos(
                `Cantidad inválida de ${producto.nombre}.`
            );
        }

        const quitados = validarIds(
            grupo.quitados ?? []
        );

        const sabores = validarIds(
            grupo.sabores ?? []
        );

        // NO PERMITIR RETIRAR INGREDIENTES FIJOS

        for (const id of quitados) {

            const ingrediente = producto.receta.find(i =>
                Number(i.id) === id
            );

            if (
                !ingrediente ||
                ingrediente.tipo !== 'movible'
            ) {

                throw errorDatos(
                    'No puedes retirar un ingrediente obligatorio.'
                );

            }

        }

        // VALIDAR SABORES

        if (
            sabores.length > producto.max_sabores ||
            (
                producto.max_sabores > 0 &&
                sabores.length === 0
            )
        ) {
            throw errorDatos(
                `Selecciona los sabores de ${producto.nombre}.`
            );
        }

        for (const saborId of sabores) {

            if (!producto.sabores.some(s =>
                Number(s.id) === saborId
            )) {
                throw errorDatos(
                    'El sabor seleccionado no es compatible.'
                );
            }

        }

        // CONSERVAR INGREDIENTES DE LA RECETA

        const ingredientes = producto.receta.map(i => ({

            ingrediente_id: Number(i.id),
            ingrediente_nombre: i.nombre,

            accion: quitados.includes(Number(i.id))
                ? 'retirado'
                : 'incluido',

            cantidad: Number(i.cantidad)

        }));

        // AGREGAR SABORES SELECCIONADOS

        for (const saborId of sabores) {

            const sabor = producto.sabores.find(s =>
                Number(s.id) === saborId
            );

            ingredientes.push({

                ingrediente_id: Number(sabor.id),
                ingrediente_nombre: sabor.nombre,
                accion: 'incluido',
                cantidad: 1

            });

        }

        const acumulado =
            (cantidades.get(productoId) || 0) + cantidad;

        if (acumulado > Number(producto.cantidad)) {

            throw errorDatos(
                `Superaste la cantidad de ${producto.nombre}.`
            );

        }

        cantidades.set(productoId, acumulado);

        detalles.push({

            producto_id: productoId,
            producto_nombre: producto.nombre,
            cantidad,
            ingredientes

        });

    }

    // COMPROBAR CANTIDADES CONTRATADAS

    for (const producto of productos) {

        const total =
            cantidades.get(Number(producto.id)) || 0;

        if (total !== Number(producto.cantidad)) {

            throw errorDatos(
                `Debes completar las ${producto.cantidad} ` +
                `unidades de ${producto.nombre}.`
            );

        }

    }

    return detalles;

}

// ==========================================
// GUARDAR ALIMENTOS DE LA RESERVACIÓN
// ==========================================

async function guardarAlimentos(
    db,
    reservacionId,
    detalles
) {

    for (const detalle of detalles) {

        const [resultado] = await db.query(`

            INSERT INTO reservacion_evento_alimentos
            (
                reservacion_id,
                producto_id,
                producto_nombre,
                cantidad,
                estado_preparacion
            )

            VALUES (?, ?, ?, ?, 'pendiente')

        `, [

            reservacionId,
            detalle.producto_id,
            detalle.producto_nombre,
            detalle.cantidad

        ]);

        for (const ingrediente of detalle.ingredientes) {

            await db.query(`

                INSERT INTO reservacion_evento_ingredientes
                (
                    alimento_id,
                    ingrediente_id,
                    ingrediente_nombre,
                    accion,
                    cantidad
                )

                VALUES (?, ?, ?, ?, ?)

            `, [

                resultado.insertId,
                ingrediente.ingrediente_id,
                ingrediente.ingrediente_nombre,
                ingrediente.accion,
                ingrediente.cantidad

            ]);

        }

    }

}

// ==========================================
// EXPORTAR FUNCIONES
// ==========================================

module.exports = {

    obtenerContenidoPaquete,
    listarPaquetesParaCaja,
    prepararAlimentos,
    guardarAlimentos

};
