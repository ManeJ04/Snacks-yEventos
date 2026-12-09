
const conexion = require('../database/db');

const RUTA = '/admin/eventos/paquetes';

// ==========================================
// FUNCIONES AUXILIARES
// ==========================================

function esAdmin(req, res) {
    if (req.usuario?.rol !== 'admin') {
        res.status(403).send(
            'Acceso exclusivo del administrador.'
        );
        return false;
    }

    return true;
}

function regresar(res, mensaje, correcto = false) {
    const parametro = correcto ? 'ok' : 'error';

    return res.redirect(
        `${RUTA}?${parametro}=${encodeURIComponent(mensaje)}`
    );
}

function errorDatos(mensaje) {
    const error = new Error(mensaje);
    error.status = 400;
    return error;
}

function arreglo(valor) {
    if (valor === undefined || valor === null) {
        return [];
    }

    return Array.isArray(valor) ? valor : [valor];
}

function validarPaquete(body) {
    const nombre = String(body.nombre || '').trim();
    const descripcion = String(body.descripcion || '').trim();
    const precio = String(body.precio_alimentos ?? '').trim();

    const incluyeLoza =
        String(body.incluye_loza) === '1' ? 1 : 0;

    if (!nombre || nombre.length > 100) {
        throw errorDatos('Escribe un nombre válido.');
    }

    if (descripcion.length > 400) {
        throw errorDatos('La descripción es demasiado larga.');
    }

    if (!/^\d{1,8}(\.\d{1,2})?$/.test(precio)) {
        throw errorDatos('Ingresa un precio válido.');
    }

    const ids = arreglo(body.producto_id);
    const cantidades = arreglo(body.cantidad);

    if (ids.length !== cantidades.length) {
        throw errorDatos('Revisa los productos y cantidades.');
    }

    const productos = [];
    const registrados = new Set();

    for (let i = 0; i < ids.length; i++) {
        const productoId = Number(ids[i]);
        const cantidad = Number(cantidades[i] || 0);

        if (
            !Number.isSafeInteger(productoId) ||
            productoId <= 0 ||
            !Number.isSafeInteger(cantidad) ||
            cantidad < 0 ||
            cantidad > 10000
        ) {
            throw errorDatos('Producto o cantidad inválida.');
        }

        if (cantidad === 0) continue;

        if (registrados.has(productoId)) {
            throw errorDatos('Hay productos repetidos.');
        }

        registrados.add(productoId);

        productos.push({
            producto_id: productoId,
            cantidad
        });
    }

    if (productos.length === 0) {
        throw errorDatos('Agrega al menos un producto.');
    }

    return {
        nombre,
        descripcion,
        precio_alimentos: Number(precio).toFixed(2),
        incluye_loza: incluyeLoza,
        productos
    };
}

// ==========================================
// CONSULTAR PAQUETES
// ==========================================

exports.getPaquetes = async (req, res) => {
    if (!esAdmin(req, res)) return;

    try {
        const db = conexion.promise();

        const [paquetes] = await db.query(`
            SELECT *
            FROM paquetes_evento
            ORDER BY id
        `);

        const [productos] = await db.query(`
            SELECT id, nombre, precio, categoria, imagen
            FROM productos
            WHERE activo = 1
            ORDER BY categoria, nombre
        `);

        const [contenidos] = await db.query(`
            SELECT
                pp.id,
                pp.paquete_id,
                pp.producto_id,
                pp.cantidad,
                p.nombre,
                p.categoria,
                p.imagen,
                p.activo
            FROM paquete_evento_productos AS pp
            INNER JOIN productos AS p
                ON pp.producto_id = p.id
            ORDER BY p.categoria, p.nombre
        `);

        const paquetesCompletos = paquetes.map(paquete => ({
            ...paquete,
            productos: contenidos.filter(
                producto => producto.paquete_id === paquete.id
            )
        }));

        return res.render('admin_paquetes_evento', {
            usuario: req.usuario,
            paquetes: paquetesCompletos,
            productos,
            mensaje: req.query.ok || '',
            error: req.query.error || ''
        });

    } catch (error) {
        console.error('Error al consultar paquetes:', error);

        return res.status(500).send(
            'No se pudieron cargar los paquetes.'
        );
    }
};

// ==========================================
// VALIDAR PRODUCTOS DEL PAQUETE
// ==========================================

async function validarProductos(db, productos) {
    const ids = productos.map(
        producto => producto.producto_id
    );

    const marcadores = ids.map(() => '?').join(', ');

    const [filas] = await db.query(`
        SELECT id, activo
        FROM productos
        WHERE id IN (${marcadores})
        FOR UPDATE
    `, ids);

    if (
        filas.length !== ids.length ||
        filas.some(producto => Number(producto.activo) !== 1)
    ) {
        throw errorDatos(
            'Uno o más productos no están disponibles.'
        );
    }
}

// ==========================================
// GUARDAR CONTENIDO DEL PAQUETE
// ==========================================

async function guardarProductos(db, paqueteId, productos) {
    for (const producto of productos) {
        await db.query(`
            INSERT INTO paquete_evento_productos
                (paquete_id, producto_id, cantidad)
            VALUES (?, ?, ?)
        `, [
            paqueteId,
            producto.producto_id,
            producto.cantidad
        ]);
    }
}

// ==========================================
// CREAR PAQUETE
// ==========================================

exports.crearPaquete = async (req, res) => {
    if (!esAdmin(req, res)) return;

    let db;

    try {
        const datos = validarPaquete(req.body);

        db = await conexion.promise().getConnection();

        await db.beginTransaction();

        const [paquetes] = await db.query(`
            SELECT id, con_alimentos, precio_alimentos
            FROM paquetes_evento
            ORDER BY id
            FOR UPDATE
        `);

        const configurados = paquetes.filter(
            paquete =>
                Number(paquete.con_alimentos) === 1 &&
                paquete.precio_alimentos !== null
        );

        if (configurados.length >= 3) {
            throw errorDatos(
                'Ya tienes los tres paquetes configurados. ' +
                'Puedes editar los existentes.'
            );
        }

        await validarProductos(db, datos.productos);

        const [resultado] = await db.query(`
            INSERT INTO paquetes_evento
                (
                    nombre,
                    con_alimentos,
                    incluye_loza,
                    descripcion,
                    precio_alimentos,
                    activo
                )
            VALUES (?, 1, ?, ?, ?, 0)
        `, [
            datos.nombre,
            datos.incluye_loza,
            datos.descripcion,
            datos.precio_alimentos
        ]);

        await guardarProductos(
            db,
            resultado.insertId,
            datos.productos
        );

        await db.commit();

        return regresar(
            res,
            'Paquete registrado correctamente como borrador.',
            true
        );

    } catch (error) {
        if (db) {
            await db.rollback().catch(console.error);
        }

        console.error('Error al crear paquete:', error);

        return regresar(
            res,
            error.code === 'ER_DUP_ENTRY'
                ? 'Ya existe un paquete con ese nombre.'
                : error.status
                    ? error.message
                    : 'No se pudo registrar el paquete.'
        );

    } finally {
        if (db) db.release();
    }
};

// ==========================================
// EDITAR PAQUETE
// ==========================================

exports.editarPaquete = async (req, res) => {
    if (!esAdmin(req, res)) return;

    let db;

    try {
        const id = Number(req.params.id);

        if (!Number.isSafeInteger(id) || id <= 0) {
            throw errorDatos('Paquete inválido.');
        }

        const datos = validarPaquete(req.body);

        db = await conexion.promise().getConnection();

        await db.beginTransaction();

        const [paquetes] = await db.query(`
            SELECT *
            FROM paquetes_evento
            WHERE id = ?
            FOR UPDATE
        `, [id]);

        if (paquetes.length === 0) {
            throw errorDatos('Paquete no encontrado.');
        }

        const paquete = paquetes[0];

        if (
            Number(paquete.con_alimentos) !== 1 ||
            paquete.precio_alimentos === null
        ) {
            throw errorDatos(
                'Este paquete pertenece al catálogo anterior.'
            );
        }

        if (Number(paquete.activo) === 1) {
            throw errorDatos(
                'Por ahora solo pueden editarse los borradores.'
            );
        }

        await validarProductos(db, datos.productos);

        await db.query(`
            UPDATE paquetes_evento
            SET nombre = ?,
                incluye_loza = ?,
                descripcion = ?,
                precio_alimentos = ?
            WHERE id = ?
        `, [
            datos.nombre,
            datos.incluye_loza,
            datos.descripcion,
            datos.precio_alimentos,
            id
        ]);

        await db.query(`
            DELETE FROM paquete_evento_productos
            WHERE paquete_id = ?
        `, [id]);

        await guardarProductos(
            db,
            id,
            datos.productos
        );

        await db.commit();

        return regresar(
            res,
            'Paquete actualizado correctamente.',
            true
        );

    } catch (error) {
        if (db) {
            await db.rollback().catch(console.error);
        }

        console.error('Error al editar paquete:', error);

        return regresar(
            res,
            error.code === 'ER_DUP_ENTRY'
                ? 'Ya existe un paquete con ese nombre.'
                : error.status
                    ? error.message
                    : 'No se pudo actualizar el paquete.'
        );

    } finally {
        if (db) db.release();
    }
};
// ==========================================
// ACTIVAR O DESACTIVAR PAQUETE
// ==========================================

exports.cambiarEstadoPaquete = async (req, res) => {
    if (!esAdmin(req, res)) return;

    let db;

    try {
        const id = Number(req.params.id);
        const estado = String(req.body.activo);

        if (!Number.isSafeInteger(id) || id <= 0) {
            throw errorDatos('Paquete inválido.');
        }

        if (!['0', '1'].includes(estado)) {
            throw errorDatos('Estado inválido.');
        }

        const activo = Number(estado);

        db = await conexion.promise().getConnection();

        await db.beginTransaction();

        const [paquetes] = await db.query(`
            SELECT *
            FROM paquetes_evento
            WHERE id = ?
            FOR UPDATE
        `, [id]);

        if (paquetes.length === 0) {
            throw errorDatos('Paquete no encontrado.');
        }

        const paquete = paquetes[0];

        if (
            Number(paquete.con_alimentos) !== 1 ||
            paquete.precio_alimentos === null
        ) {
            throw errorDatos(
                'No puedes modificar un paquete anterior.'
            );
        }

        // Validar productos antes de activar
        if (activo === 1) {

            const [productos] = await db.query(`
                SELECT producto_id, cantidad
                FROM paquete_evento_productos
                WHERE paquete_id = ?
                FOR UPDATE
            `, [id]);

            if (
                productos.length === 0 ||
                productos.some(p => Number(p.cantidad) <= 0)
            ) {
                throw errorDatos(
                    'El paquete debe tener productos válidos.'
                );
            }

            await validarProductos(db, productos);
        }

        await db.query(`
            UPDATE paquetes_evento
            SET activo = ?
            WHERE id = ?
        `, [activo, id]);

        await db.commit();

        return regresar(
            res,
            activo === 1
                ? 'Paquete activado correctamente.'
                : 'Paquete desactivado correctamente.',
            true
        );

    } catch (error) {

        if (db) {
            await db.rollback().catch(console.error);
        }

        console.error(
            'Error al cambiar estado del paquete:',
            error
        );

        return regresar(
            res,
            error.status
                ? error.message
                : 'No se pudo cambiar el estado del paquete.'
        );

    } finally {
        if (db) db.release();
    }
};
// ELIMINAR PAQUETE
exports.eliminarPaquete = async (req, res) => {
    if (!esAdmin(req, res)) return;

    let db;

    try {
        const id = Number(req.params.id);

        if (!Number.isSafeInteger(id) || id <= 0) {
            throw errorDatos('Paquete inválido.');
        }

        db = await conexion.promise().getConnection();
        await db.beginTransaction();

        const [paquetes] = await db.query(`
            SELECT *
            FROM paquetes_evento
            WHERE id = ?
            FOR UPDATE
        `, [id]);

        if (!paquetes.length) {
            throw errorDatos('Paquete no encontrado.');
        }

        const paquete = paquetes[0];

        if (
            Number(paquete.con_alimentos) !== 1 ||
            paquete.precio_alimentos === null
        ) {
            throw errorDatos('No puedes eliminar un paquete anterior.');
        }

        if (Number(paquete.activo) === 1) {
            throw errorDatos('Desactiva el paquete antes de eliminarlo.');
        }

        // Comprobar referencias mediante llaves foráneas
        const [referencias] = await db.query(`
            SELECT TABLE_NAME, COLUMN_NAME
            FROM information_schema.KEY_COLUMN_USAGE
            WHERE REFERENCED_TABLE_SCHEMA = DATABASE()
            AND REFERENCED_TABLE_NAME = 'paquetes_evento'
            AND REFERENCED_COLUMN_NAME = 'id'
            AND TABLE_NAME <> 'paquete_evento_productos'
            AND TABLE_SCHEMA = DATABASE()
        `);

        for (const referencia of referencias) {
            const [registros] = await db.query(
                'SELECT 1 FROM ?? WHERE ?? = ? LIMIT 1 FOR UPDATE',
                [referencia.TABLE_NAME, referencia.COLUMN_NAME, id]
            );

            if (registros.length) {
                throw errorDatos(
                    'No puedes eliminar un paquete utilizado en reservaciones.'
                );
            }
        }

        await db.query(`
            DELETE FROM paquete_evento_productos
            WHERE paquete_id = ?
        `, [id]);

        await db.query(`
            DELETE FROM paquetes_evento
            WHERE id = ?
        `, [id]);

        await db.commit();

        return regresar(res, 'Paquete eliminado correctamente.', true);

    } catch (error) {

        if (db) {
            await db.rollback().catch(console.error);
        }

        console.error(error);

        return regresar(
            res,
            error.status
                ? error.message
                : 'No se pudo eliminar el paquete.'
        );

    } finally {
        if (db) db.release();
    }
};