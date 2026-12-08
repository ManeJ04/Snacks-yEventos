const conexion = require('../database/db');

const CATEGORIAS = ['comida', 'snack', 'bebida'];

function esAdmin(req, res) {
    if (req.usuario?.rol !== 'admin') {
        res.redirect('/');
        return false;
    }
    return true;
}

function idsValidos(valor) {
    const lista = Array.isArray(valor)
        ? valor
        : valor === undefined ? [] : [valor];

    return [...new Set(
        lista.map(Number).filter(id =>
            Number.isSafeInteger(id) && id > 0
        )
    )];
}

function errorDatos(mensaje, status = 400) {
    const error = new Error(mensaje);
    error.status = status;
    return error;
}

function precioValido(valor) {
    const texto = String(valor ?? '').trim();
    return /^\d{1,8}(\.\d{1,2})?$/.test(texto);
}

// VALIDAR RUTAS DE FOTOGRAFÍAS

function rutaImagen(valor, carpeta) {
    if (valor === undefined) return undefined;

    if (typeof valor !== 'string') return false;

    const ruta = valor.trim();

    if (!ruta) return null;

    const prefijo = '/img/' + carpeta + '/';

    if (ruta.length > 255 || !ruta.startsWith(prefijo)) {
        return false;
    }

    const archivo = ruta.slice(prefijo.length);

    if (
        !/^[\p{L}\p{N}_ .-]+\.(png|jpe?g|webp|gif|avif)$/iu.test(archivo) ||
        archivo.includes('..')
    ) {
        return false;
    }

    return ruta;
}

function validarIngrediente(body) {
    const nombre = String(body.nombre || '').trim();
    const categoria = body.categoria;

    const imagen = rutaImagen(body.imagen, 'ingredientes');

    if (imagen === false) return null;

    const precio_base = Number(body.precio_base);
    const precio_extra = Number(body.precio_extra);
    const tipos_producto = idsValidos(body.tipos_producto);

    const marcado = valor =>
        valor === true || valor === '1' || valor === 'on';

    const es_aderezo = marcado(body.es_aderezo) ? 1 : 0;
    const es_sabor = !es_aderezo && marcado(body.es_sabor) ? 1 : 0;

    const permite_extra = !es_sabor && !es_aderezo &&
        marcado(body.permite_extra) ? 1 : 0;

    const max_extra = es_aderezo
        ? 1
        : Number(body.max_extra ?? 20);

    if (
        !nombre ||
        nombre.length > 100 ||
        !CATEGORIAS.includes(categoria) ||
        !precioValido(body.precio_base) ||
        !precioValido(body.precio_extra) ||
        !Number.isFinite(precio_base) ||
        !Number.isFinite(precio_extra) ||
        tipos_producto.length === 0 ||
        !Number.isInteger(max_extra) ||
        max_extra < 1 ||
        max_extra > 20
    ) {
        return null;
    }

    return {
        nombre,
        categoria,
        imagen,
        precio_base,
        precio_extra,
        tipos_producto,
        permite_extra,
        max_extra,
        es_sabor,
        es_aderezo
    };
}

function validarProducto(body) {
    const nombre = String(body.nombre || '').trim();
    const categoria = body.categoria;
    const precio = Number(body.precio);
    const tipo_producto_id = Number(body.tipo_producto_id);

    const imagen = rutaImagen(body.imagen, 'productos');

    if (imagen === false) return null;

    const ids = idsValidos(body.ingredientes);
    const obligatorios = idsValidos(body.obligatorios);

    if (
        !nombre ||
        nombre.length > 100 ||
        !CATEGORIAS.includes(categoria) ||
        !precioValido(body.precio) ||
        !Number.isFinite(precio) ||
        !Number.isSafeInteger(tipo_producto_id) ||
        tipo_producto_id < 1 ||
        ids.length === 0 ||
        obligatorios.some(id => !ids.includes(id))
    ) {
        return null;
    }

    const ingredientes = [];

    for (const id of ids) {
        const cantidad = Number(body[`cantidad_${id}`]);

        if (
            !Number.isSafeInteger(cantidad) ||
            cantidad < 1 ||
            cantidad > 50
        ) {
            return null;
        }

        ingredientes.push({
            ingrediente_id: id,
            cantidad,
            tipo: obligatorios.includes(id)
                ? 'fijo'
                : 'movible'
        });
    }

    return {
        nombre,
        categoria,
        precio,
        imagen,
        tipo_producto_id,
        ingredientes
    };
}

// ==========================================
// MESAS
// ==========================================

exports.getMesas = (req, res) => {
    if (!esAdmin(req, res)) return;

    conexion.query(
        'SELECT * FROM mesas ORDER BY numero ASC',
        (error, mesas) => {
            if (error) {
                console.error(error);
                return res.status(500).send(
                    'Error al consultar mesas'
                );
            }

            res.render('admin_mesas', {
                usuario: req.usuario,
                mesas
            });
        }
    );
};

exports.addMesa = (req, res) => {
    if (!esAdmin(req, res)) return;

    const numero = Number(req.body.numero);

    if (!Number.isSafeInteger(numero) || numero < 1) {
        return res.status(400).send(
            'Número de mesa inválido'
        );
    }

    conexion.query(
        'INSERT INTO mesas SET ?',
        { numero, activa: true },
        error => {
            if (error) {
                console.error(error);
                return res.status(500).send(
                    'Error al agregar mesa'
                );
            }

            res.redirect('/admin/mesas');
        }
    );
};

exports.deleteMesa = (req, res) => {
    if (!esAdmin(req, res)) return;

    conexion.query(
        'DELETE FROM mesas WHERE id = ?',
        [req.params.id],
        error => {
            if (error) {
                console.error(error);
                return res.status(500).send(
                    'Error al eliminar mesa'
                );
            }

            res.redirect('/admin/mesas');
        }
    );
};

// ==========================================
// PRODUCTOS
// ==========================================

exports.getProductos = async (req, res) => {
    if (!esAdmin(req, res)) return;

    try {
        const db = conexion.promise();

        const [productos] = await db.query(`
            SELECT p.*, t.nombre AS tipo_nombre,
                   t.max_sabores
            FROM productos p
            LEFT JOIN tipos_producto t
                ON t.id = p.tipo_producto_id
            ORDER BY p.categoria, p.nombre
        `);

        const [tiposProducto] = await db.query(`
            SELECT id, nombre, categoria, max_sabores
            FROM tipos_producto
            WHERE activo = 1
            ORDER BY categoria, nombre
        `);

        const [ingredientes] = await db.query(`
            SELECT *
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

        const [relaciones] = await db.query(`
            SELECT
                pi.producto_id,
                pi.ingrediente_id,
                pi.cantidad,
                pi.tipo,
                i.nombre,
                i.imagen
            FROM producto_ingrediente pi
            INNER JOIN ingredientes i
                ON i.id = pi.ingrediente_id
            ORDER BY pi.producto_id, i.nombre
        `);

        const ingredientesPorProducto = {};

        for (const item of relaciones) {
            (ingredientesPorProducto[item.producto_id] ||= [])
                .push(item);
        }

        res.render('admin_productos', {
            usuario: req.usuario,
            productos,
            ingredientes,
            tiposProducto,
            ingredientesPorProducto
        });

    } catch (error) {
        console.error('Error al consultar productos:', error);

        res.status(500).send(
            'Error al cargar el catálogo'
        );
    }
};

async function guardarProducto(req, res, productoId = null) {
    if (!esAdmin(req, res)) return;

    const datos = validarProducto(req.body);

    if (!datos) {
        return res.status(400).send(
            'Verifica el producto, tipo, receta, cantidades y ruta de fotografía.'
        );
    }

    let connection;

    try {
        connection = await conexion.promise().getConnection();
        await connection.beginTransaction();

        const [tipos] = await connection.query(`
            SELECT id
            FROM tipos_producto
            WHERE id = ? AND categoria = ? AND activo = 1
        `, [
            datos.tipo_producto_id,
            datos.categoria
        ]);

        if (tipos.length !== 1) {
            throw errorDatos(
                'El tipo de producto no es válido.'
            );
        }

        const ids = datos.ingredientes.map(
            ing => ing.ingrediente_id
        );

        const marcadores = ids.map(() => '?').join(',');

        // Los sabores y aderezos se eligen en caja,
        // no forman parte de la receta base.

        const [validos] = await connection.query(`
            SELECT i.id, i.nombre, i.max_extra
            FROM ingredientes i
            INNER JOIN ingrediente_tipo_producto itp
                ON itp.ingrediente_id = i.id
            WHERE i.activo = 1
              AND i.es_sabor = 0
              AND i.es_aderezo = 0
              AND i.categoria = ?
              AND itp.tipo_producto_id = ?
              AND i.id IN (${marcadores})
        `, [
            datos.categoria,
            datos.tipo_producto_id,
            ...ids
        ]);

        if (validos.length !== ids.length) {
            throw errorDatos(
                'Hay ingredientes incompatibles, sabores o aderezos en la receta.'
            );
        }

        // Verificar máximos también desde el servidor.

        for (const seleccionado of datos.ingredientes) {
            const ingrediente = validos.find(
                ing => Number(ing.id) === seleccionado.ingrediente_id
            );

            if (
                !ingrediente ||
                seleccionado.cantidad > Number(ingrediente.max_extra)
            ) {
                throw errorDatos(
                    `La cantidad base de ${ingrediente?.nombre || 'un ingrediente'} ` +
                    `no puede superar ${ingrediente?.max_extra || 1}.`
                );
            }
        }

        let id = productoId;

        if (id !== null) {

            const campos = [
                'nombre = ?',
                'precio = ?',
                'categoria = ?',
                'tipo_producto_id = ?'
            ];

            const parametrosProducto = [
                datos.nombre,
                datos.precio,
                datos.categoria,
                datos.tipo_producto_id
            ];

            // Conservar la fotografía si no se envía el campo.

            if (datos.imagen !== undefined) {
                campos.push('imagen = ?');
                parametrosProducto.push(datos.imagen);
            }

            parametrosProducto.push(id);

            const [resultado] = await connection.query(`
                UPDATE productos
                SET ${campos.join(', ')}
                WHERE id = ?
            `, parametrosProducto);

            if (resultado.affectedRows === 0) {
                throw errorDatos(
                    'Producto no encontrado.',
                    404
                );
            }

            await connection.query(
                'DELETE FROM producto_ingrediente WHERE producto_id = ?',
                [id]
            );

        } else {

            const [resultado] = await connection.query(`
                INSERT INTO productos
                    (
                        nombre,
                        precio,
                        categoria,
                        tipo_producto_id,
                        imagen,
                        activo
                    )
                VALUES (?, ?, ?, ?, ?, 1)
            `, [
                datos.nombre,
                datos.precio,
                datos.categoria,
                datos.tipo_producto_id,
                datos.imagen ?? null
            ]);

            id = resultado.insertId;
        }

        const valores = datos.ingredientes
            .map(() => '(?, ?, ?, ?)')
            .join(',');

        const parametros = [];

        for (const ing of datos.ingredientes) {
            parametros.push(
                id,
                ing.ingrediente_id,
                ing.cantidad,
                ing.tipo
            );
        }

        await connection.query(`
            INSERT INTO producto_ingrediente
                (producto_id, ingrediente_id, cantidad, tipo)
            VALUES ${valores}
        `, parametros);

        await connection.commit();

        return res.redirect('/admin/productos');

    } catch (error) {

        if (connection) {
            try {
                await connection.rollback();
            } catch (e) {
                console.error(e);
            }
        }

        console.error('Error al guardar producto:', error);

        return res.status(error.status || 500).send(
            error.status
                ? error.message
                : 'No se pudo guardar el producto.'
        );

    } finally {
        if (connection) connection.release();
    }
}

exports.addProducto = (req, res) => {
    return guardarProducto(req, res);
};

exports.editProducto = (req, res) => {
    const id = Number(req.params.id);

    if (!Number.isSafeInteger(id) || id <= 0) {
        return res.status(400).send(
            'ID de producto inválido.'
        );
    }

    return guardarProducto(req, res, id);
};

exports.deleteProducto = (req, res) => {
    if (!esAdmin(req, res)) return;

    conexion.query(
        'DELETE FROM productos WHERE id = ?',
        [req.params.id],
        error => {
            if (error) {
                console.error(error);
                return res.status(500).send(
                    'Error al eliminar producto'
                );
            }

            res.redirect('/admin/productos');
        }
    );
};

// ==========================================
// INGREDIENTES
// ==========================================

async function guardarCompatibilidades(
    connection, ingredienteId, datos, editar = false
) {
    const ids = datos.tipos_producto;
    const marcadores = ids.map(() => '?').join(',');

    const [tipos] = await connection.query(`
        SELECT id
        FROM tipos_producto
        WHERE id IN (${marcadores})
          AND categoria = ?
          AND activo = 1
    `, [
        ...ids,
        datos.categoria
    ]);

    if (tipos.length !== ids.length) {
        throw errorDatos(
            'Selecciona tipos de producto activos de la misma categoría.'
        );
    }

    if (editar) {

        const [usos] = await connection.query(`
            SELECT DISTINCT p.tipo_producto_id, p.categoria
            FROM producto_ingrediente pi
            INNER JOIN productos p
                ON p.id = pi.producto_id
            WHERE pi.ingrediente_id = ?
        `, [ingredienteId]);

        if (usos.some(p =>
            p.categoria !== datos.categoria ||
            !ids.includes(Number(p.tipo_producto_id))
        )) {
            throw errorDatos(
                'El ingrediente ya se utiliza en recetas. ' +
                'Conserva sus tipos actuales o retíralo primero ' +
                'de las recetas correspondientes.'
            );
        }

        await connection.query(
            `DELETE FROM ingrediente_tipo_producto
             WHERE ingrediente_id = ?`,
            [ingredienteId]
        );
    }

    const valores = ids.map(() => '(?, ?)').join(',');

    const parametros = ids.flatMap(tipoId =>
        [ingredienteId, tipoId]
    );

    await connection.query(`
        INSERT INTO ingrediente_tipo_producto
            (ingrediente_id, tipo_producto_id)
        VALUES ${valores}
    `, parametros);
}

exports.getIngredientes = async (req, res) => {
    if (!esAdmin(req, res)) return;

    try {
        const db = conexion.promise();

        const [ingredientes] = await db.query(`
            SELECT *
            FROM ingredientes
            ORDER BY categoria, nombre
        `);

        const [tiposProducto] = await db.query(`
            SELECT id, nombre, categoria
            FROM tipos_producto
            WHERE activo = 1
            ORDER BY categoria, nombre
        `);

        const [relaciones] = await db.query(`
            SELECT ingrediente_id, tipo_producto_id
            FROM ingrediente_tipo_producto
        `);

        const tiposPorIngrediente = {};

        for (const relacion of relaciones) {
            (tiposPorIngrediente[relacion.ingrediente_id] ||= [])
                .push(Number(relacion.tipo_producto_id));
        }

        res.render('admin_ingredientes', {
            usuario: req.usuario,
            ingredientes,
            tiposProducto,
            tiposPorIngrediente
        });

    } catch (error) {

        console.error('Error al consultar ingredientes:', error);

        res.status(500).send(
            'Error al consultar ingredientes'
        );
    }
};

async function crearIngrediente(datos) {
    let connection;

    try {
        connection = await conexion.promise().getConnection();
        await connection.beginTransaction();

        const [resultado] = await connection.query(`
            INSERT INTO ingredientes
                (
                    nombre,
                    categoria,
                    precio_base,
                    precio_extra,
                    permite_extra,
                    max_extra,
                    es_sabor,
                    es_aderezo,
                    imagen,
                    activo
                )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
        `, [
            datos.nombre,
            datos.categoria,
            datos.precio_base,
            datos.precio_extra,
            datos.permite_extra,
            datos.max_extra,
            datos.es_sabor,
            datos.es_aderezo,
            datos.imagen ?? null
        ]);

        await guardarCompatibilidades(
            connection,
            resultado.insertId,
            datos
        );

        await connection.commit();

        return resultado.insertId;

    } catch (error) {

        if (connection) {
            try {
                await connection.rollback();
            } catch (e) {
                console.error(e);
            }
        }

        throw error;

    } finally {
        if (connection) connection.release();
    }
}

exports.addIngrediente = async (req, res) => {
    if (!esAdmin(req, res)) return;

    const datos = validarIngrediente(req.body);

    if (!datos) {
        return res.status(400).send(
            'Revisa los datos, tipos y fotografía del ingrediente.'
        );
    }

    try {

        await crearIngrediente(datos);

        return res.redirect('/admin/ingredientes');

    } catch (error) {

        console.error(error);

        return res.status(error.status || 500).send(
            error.status
                ? error.message
                : 'Error al guardar ingrediente.'
        );
    }
};

exports.addIngredienteRapido = async (req, res) => {
    if (req.usuario?.rol !== 'admin') {
        return res.status(403).json({
            error: 'Acceso denegado.'
        });
    }

    const datos = validarIngrediente(req.body);

    if (!datos) {
        return res.status(400).json({
            error: 'Verifica los datos del ingrediente y su fotografía.'
        });
    }

    try {

        const id = await crearIngrediente(datos);

        return res.status(201).json({
            id,
            ...datos,
            imagen: datos.imagen ?? null,
            tipos: datos.tipos_producto
        });

    } catch (error) {

        console.error(error);

        return res.status(error.status || 500).json({
            error: error.status
                ? error.message
                : 'No se pudo guardar el ingrediente.'
        });
    }
};

exports.editIngrediente = async (req, res) => {
    if (!esAdmin(req, res)) return;

    const id = Number(req.params.id);
    const datos = validarIngrediente(req.body);

    if (!Number.isSafeInteger(id) || id < 1 || !datos) {
        return res.status(400).send(
            'Datos del ingrediente inválidos.'
        );
    }

    let connection;

    try {

        connection = await conexion.promise().getConnection();
        await connection.beginTransaction();

        const campos = [
            'nombre = ?',
            'categoria = ?',
            'precio_base = ?',
            'precio_extra = ?',
            'permite_extra = ?',
            'max_extra = ?',
            'es_sabor = ?',
            'es_aderezo = ?'
        ];

        const parametros = [
            datos.nombre,
            datos.categoria,
            datos.precio_base,
            datos.precio_extra,
            datos.permite_extra,
            datos.max_extra,
            datos.es_sabor,
            datos.es_aderezo
        ];

        // Conservar la imagen si no se envía el campo.

        if (datos.imagen !== undefined) {
            campos.push('imagen = ?');
            parametros.push(datos.imagen);
        }

        parametros.push(id);

        const [resultado] = await connection.query(`
            UPDATE ingredientes
            SET ${campos.join(', ')}
            WHERE id = ?
        `, parametros);

        if (resultado.affectedRows === 0) {
            throw errorDatos(
                'Ingrediente no encontrado.',
                404
            );
        }

        await guardarCompatibilidades(
            connection,
            id,
            datos,
            true
        );

        await connection.commit();

        return res.redirect('/admin/ingredientes');

    } catch (error) {

        if (connection) {
            try {
                await connection.rollback();
            } catch (e) {
                console.error(e);
            }
        }

        console.error('Error al editar ingrediente:', error);

        return res.status(error.status || 500).send(
            error.status
                ? error.message
                : 'No se pudo editar el ingrediente.'
        );

    } finally {
        if (connection) connection.release();
    }
};

exports.deleteIngrediente = (req, res) => {
    if (!esAdmin(req, res)) return;

    conexion.query(
        'DELETE FROM ingredientes WHERE id = ?',
        [req.params.id],
        error => {
            if (error) {
                console.error(error);
                return res.status(500).send(
                    'Error al eliminar ingrediente'
                );
            }

            res.redirect('/admin/ingredientes');
        }
    );
};