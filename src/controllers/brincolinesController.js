const conexion = require('../database/db');

// ==========================================
// SNACKS & MORE - SPRINT 5
// ADMINISTRACION DE BRINCOLINES
// ==========================================

const TIPOS = ['chico', 'mediano', 'grande'];

const ESTADOS_FISICOS = [
    'operativo',
    'mantenimiento',
    'fuera_servicio'
];

// ==========================================
// 1. FUNCIONES AUXILIARES
// ==========================================

function esAdministrador(req, res) {
    if (req.usuario?.rol !== 'admin') {
        res.status(403).send(
            'Solo el administrador puede gestionar el inventario.'
        );

        return false;
    }

    return true;
}

function idValido(valor) {
    const id = Number(valor);

    return Number.isSafeInteger(id) && id > 0;
}

function decimalValido(valor, enteros, positivo = true) {
    const texto = String(valor ?? '').trim();

    const expresion = new RegExp(
        '^\\d{1,' + enteros + '}(\\.\\d{1,2})?$'
    );

    if (!expresion.test(texto)) {
        return null;
    }

    const numero = Number(texto);

    if (
        !Number.isFinite(numero) ||
        (positivo && numero <= 0)
    ) {
        return null;
    }

    return numero.toFixed(2);
}

function aCentavos(valor) {
    return Math.round(Number(valor) * 100);
}

function validarDatos(body) {
    const codigo = String(
        body.codigo || ''
    ).trim().toUpperCase();

    const nombre = String(
        body.nombre || ''
    ).trim();

    const tipo = String(
        body.tipo || ''
    );

    const descripcion = String(
        body.descripcion || ''
    ).trim();

    const imagen = String(body.imagen ?? '').trim();

    if (imagen.length > 255 ||
        (imagen && !/^\/img\/brincolines\/[a-zA-Z0-9_-]+\.(png|jpe?g|webp|gif)$/i.test(imagen))) {
        return {
            ok: false,
            error: 'La fotografía debe ser una ruta /img/brincolines/nombre.png (o jpg, jpeg, webp, gif).'
        };
    }

    const largo = decimalValido(
        body.largo_m,
        4
    );

    const ancho = decimalValido(
        body.ancho_m,
        4
    );

    const alto = decimalValido(
        body.alto_m,
        4
    );

    const espacioLargo = decimalValido(
        body.espacio_minimo_largo_m,
        4
    );

    const espacioAncho = decimalValido(
        body.espacio_minimo_ancho_m,
        4
    );

    const precio = decimalValido(
        body.precio_renta,
        8,
        false
    );

    const deposito = decimalValido(
        body.deposito_garantia,
        8,
        false
    );

    const electricidad = String(
        body.requiere_electricidad ?? ''
    );

    const estadoFisico = String(
        body.estado_fisico || 'operativo'
    );

    if (
        !/^[A-Z0-9_-]{2,30}$/.test(codigo) ||
        !nombre ||
        nombre.length > 120 ||
        !TIPOS.includes(tipo) ||
        descripcion.length > 500
    ) {
        return {
            ok: false,
            error:
                'Revisa el código, nombre, tipo y descripción.'
        };
    }

    if (
        largo === null ||
        ancho === null ||
        alto === null ||
        espacioLargo === null ||
        espacioAncho === null
    ) {
        return {
            ok: false,
            error:
                'Las dimensiones y el espacio mínimo deben ser números positivos.'
        };
    }

    if (
        aCentavos(espacioLargo) < aCentavos(largo) ||
        aCentavos(espacioAncho) < aCentavos(ancho)
    ) {
        return {
            ok: false,
            error:
                'El espacio mínimo de instalación no puede ser ' +
                'menor que el tamaño del brincolín.'
        };
    }

    if (
        precio === null ||
        deposito === null
    ) {
        return {
            ok: false,
            error:
                'El precio de renta y el depósito deben ser importes válidos.'
        };
    }

    if (!['0', '1'].includes(electricidad)) {
        return {
            ok: false,
            error:
                'Indica si el brincolín necesita electricidad.'
        };
    }

    if (!ESTADOS_FISICOS.includes(estadoFisico)) {
        return {
            ok: false,
            error:
                'El estado físico seleccionado no es válido.'
        };
    }

    return {
        ok: true,

        datos: {
            codigo,
            nombre,
            tipo,
            descripcion,
            imagen: imagen || null,

            largo_m: largo,
            ancho_m: ancho,
            alto_m: alto,

            espacio_minimo_largo_m: espacioLargo,
            espacio_minimo_ancho_m: espacioAncho,

            requiere_electricidad: Number(electricidad),

            precio_renta: precio,
            deposito_garantia: deposito,

            estado_fisico: estadoFisico
        }
    };
}

function regresar(
    res,
    mensaje,
    correcto = false
) {
    const parametro = correcto ? 'ok' : 'error';

    return res.redirect(
        '/admin/brincolines?' +
        parametro + '=' +
        encodeURIComponent(mensaje)
    );
}

// Comprueba ocupaciones activas y futuras.
//
// IMPORTANTE:
// - "en_uso" bloquea la unidad hasta liberarla.
// - "reservado" bloquea una unidad cuya ocupación
//   todavía no ha terminado.
//
// Los controladores de rentas que construiremos
// después deben bloquear primero el registro físico
// del brincolín antes de insertar una ocupación.
async function tieneAsignacionesVigentes(
    connection,
    brincolinId
) {
    const [filas] = await connection.query(`
        SELECT id
        FROM ocupaciones_brincolines

        WHERE brincolin_id = ?

          AND (
              estado = 'en_uso'

              OR (
                  estado = 'reservado'
                  AND fin > NOW()
              )
          )

        LIMIT 1
    `, [brincolinId]);

    return filas.length > 0;
}

// ==========================================
// 2. CONSULTAR INVENTARIO
// ==========================================

exports.getBrincolines = async (req, res) => {
    if (!esAdministrador(req, res)) {
        return;
    }

    try {
        const [brincolines] =
            await conexion.promise().query(`
                SELECT
                    b.*,

                    (
                        SELECT COUNT(*)
                        FROM ocupaciones_brincolines o

                        WHERE o.brincolin_id = b.id
                          AND o.estado = 'reservado'
                          AND o.fin > NOW()

                    ) AS reservas_vigentes,

                    (
                        SELECT COUNT(*)
                        FROM ocupaciones_brincolines o

                        WHERE o.brincolin_id = b.id
                          AND o.estado = 'en_uso'

                    ) AS ocupaciones_en_uso,

                    (
                        SELECT COUNT(*)
                        FROM ocupaciones_brincolines o

                        WHERE o.brincolin_id = b.id
                          AND o.estado = 'reservado'
                          AND o.inicio <= NOW()
                          AND o.fin > NOW()

                    ) AS reservas_actuales

                FROM brincolines b

                ORDER BY
                    b.activo DESC,
                    b.codigo ASC
            `);

        const resumen = {
            total: brincolines.length,
            activos: 0,
            disponibles_ahora: 0,
            mantenimiento: 0,
            ocupados_ahora: 0
        };

        brincolines.forEach(brincolin => {
            const activo =
                Number(brincolin.activo) === 1;

            const operativo =
                brincolin.estado_fisico === 'operativo';

            const ocupado =
                Number(brincolin.ocupaciones_en_uso) > 0 ||
                Number(brincolin.reservas_actuales) > 0;

            if (activo) {
                resumen.activos++;
            }

            if (
                brincolin.estado_fisico === 'mantenimiento'
            ) {
                resumen.mantenimiento++;
            }

            if (ocupado) {
                resumen.ocupados_ahora++;
            }

            if (activo && operativo && !ocupado) {
                resumen.disponibles_ahora++;
            }
        });

        res.set('Cache-Control', 'no-store');

        return res.render('admin_brincolines', {
            usuario: req.usuario,
            brincolines,
            resumen,
            mensaje: req.query.ok || '',
            error: req.query.error || ''
        });

    } catch (error) {
        console.error(
            'Error al consultar inventario de brincolines:',
            error
        );

        return res.status(500).send(
            'No se pudo cargar el inventario de brincolines.'
        );
    }
};

// ==========================================
// 3. REGISTRAR NUEVO BRINCOLÍN
// ==========================================

exports.crearBrincolin = async (req, res) => {
    if (!esAdministrador(req, res)) {
        return;
    }

    const validacion = validarDatos(req.body || {});

    if (!validacion.ok) {
        return regresar(
            res,
            validacion.error
        );
    }

    const b = validacion.datos;

    try {
        await conexion.promise().query(`
            INSERT INTO brincolines
                (
                    codigo,
                    nombre,
                    tipo,
                    descripcion,

                    largo_m,
                    ancho_m,
                    alto_m,

                    espacio_minimo_largo_m,
                    espacio_minimo_ancho_m,

                    requiere_electricidad,

                    precio_renta,
                    deposito_garantia,

                    estado_fisico,
                    imagen,
                    activo
                )

            VALUES (
                ?, ?, ?, ?,
                ?, ?, ?,
                ?, ?,
                ?,
                ?, ?,
                ?, ?, 1
            )
        `, [
            b.codigo,
            b.nombre,
            b.tipo,
            b.descripcion || null,

            b.largo_m,
            b.ancho_m,
            b.alto_m,

            b.espacio_minimo_largo_m,
            b.espacio_minimo_ancho_m,

            b.requiere_electricidad,

            b.precio_renta,
            b.deposito_garantia,

            b.estado_fisico,
            b.imagen
        ]);

        return regresar(
            res,
            'Brincolín registrado correctamente.',
            true
        );

    } catch (error) {
        console.error(
            'Error al registrar brincolín:',
            error
        );

        if (error.code === 'ER_DUP_ENTRY') {
            return regresar(
                res,
                'Ya existe un brincolín con ese código.'
            );
        }

        return regresar(
            res,
            'No se pudo registrar el brincolín.'
        );
    }
};

// ==========================================
// 4. EDITAR BRINCOLÍN
// ==========================================

exports.editarBrincolin = async (req, res) => {
    if (!esAdministrador(req, res)) {
        return;
    }

    const id = Number(req.params.id);

    if (!idValido(id)) {
        return regresar(
            res,
            'ID de brincolín inválido.'
        );
    }

    const validacion = validarDatos(req.body || {});

    if (!validacion.ok) {
        return regresar(
            res,
            validacion.error
        );
    }

    const b = validacion.datos;

    let connection;

    try {
        connection =
            await conexion.promise().getConnection();

        await connection.beginTransaction();

        // Bloquear primero la unidad física.
        const [existentes] = await connection.query(`
            SELECT *
            FROM brincolines
            WHERE id = ?
            FOR UPDATE
        `, [id]);

        if (existentes.length === 0) {
            await connection.rollback();

            return regresar(
                res,
                'El brincolín que intentas editar no existe.'
            );
        }

        const actual = existentes[0];

        const cambiaDimensiones = [
            ['largo_m', b.largo_m],
            ['ancho_m', b.ancho_m],
            ['alto_m', b.alto_m],
            [
                'espacio_minimo_largo_m',
                b.espacio_minimo_largo_m
            ],
            [
                'espacio_minimo_ancho_m',
                b.espacio_minimo_ancho_m
            ]
        ].some(([campo, nuevo]) =>
            aCentavos(actual[campo]) !== aCentavos(nuevo)
        );

        const retiraDeServicio =
            b.estado_fisico !== 'operativo' &&
            actual.estado_fisico === 'operativo';

        // Evitar invalidar reservas ya comprometidas.
        if (cambiaDimensiones || retiraDeServicio) {
            const tieneReservas =
                await tieneAsignacionesVigentes(
                    connection,
                    id
                );

            if (tieneReservas) {
                await connection.rollback();

                return regresar(
                    res,
                    'El brincolín tiene asignaciones activas o futuras. ' +
                    'No puedes cambiar sus dimensiones ni retirarlo ' +
                    'de servicio hasta resolverlas.'
                );
            }
        }

        const [resultado] = await connection.query(`
            UPDATE brincolines

            SET
                codigo = ?,
                nombre = ?,
                tipo = ?,
                descripcion = ?,

                largo_m = ?,
                ancho_m = ?,
                alto_m = ?,

                espacio_minimo_largo_m = ?,
                espacio_minimo_ancho_m = ?,

                requiere_electricidad = ?,

                precio_renta = ?,
                deposito_garantia = ?,

                estado_fisico = ?,
                imagen = ?

            WHERE id = ?
        `, [
            b.codigo,
            b.nombre,
            b.tipo,
            b.descripcion || null,

            b.largo_m,
            b.ancho_m,
            b.alto_m,

            b.espacio_minimo_largo_m,
            b.espacio_minimo_ancho_m,

            b.requiere_electricidad,

            b.precio_renta,
            b.deposito_garantia,

            b.estado_fisico,
            b.imagen,
            id
        ]);

        if (resultado.affectedRows === 0) {
            throw new Error(
                'No se pudo actualizar el brincolín.'
            );
        }

        await connection.commit();

        return regresar(
            res,
            'Brincolín actualizado correctamente.',
            true
        );

    } catch (error) {
        if (connection) {
            try {
                await connection.rollback();
            } catch (e) {
                console.error(
                    'Error al revertir edición:',
                    e
                );
            }
        }

        console.error(
            'Error al editar brincolín:',
            error
        );

        if (error.code === 'ER_DUP_ENTRY') {
            return regresar(
                res,
                'Otro brincolín ya utiliza ese código.'
            );
        }

        return regresar(
            res,
            'No se pudo actualizar el brincolín.'
        );

    } finally {
        if (connection) {
            connection.release();
        }
    }
};

// ==========================================
// 5. ACTIVAR O DESACTIVAR BRINCOLÍN
// ==========================================

exports.cambiarEstadoBrincolin = async (req, res) => {
    if (!esAdministrador(req, res)) {
        return;
    }

    const id = Number(req.params.id);

    if (!idValido(id)) {
        return regresar(
            res,
            'ID de brincolín inválido.'
        );
    }

    let connection;

    try {
        connection =
            await conexion.promise().getConnection();

        await connection.beginTransaction();

        const [filas] = await connection.query(`
            SELECT id, activo
            FROM brincolines
            WHERE id = ?
            FOR UPDATE
        `, [id]);

        if (filas.length === 0) {
            await connection.rollback();

            return regresar(
                res,
                'Brincolín no encontrado.'
            );
        }

        const activoActual =
            Number(filas[0].activo) === 1;

        // Solo impedimos desactivar cuando existen
        // ocupaciones activas o futuras.
        if (activoActual) {
            const tieneReservas =
                await tieneAsignacionesVigentes(
                    connection,
                    id
                );

            if (tieneReservas) {
                await connection.rollback();

                return regresar(
                    res,
                    'No puedes desactivar este brincolín: ' +
                    'tiene una reservación futura o sigue en uso.'
                );
            }
        }

        const nuevoEstado = activoActual ? 0 : 1;

        await connection.query(`
            UPDATE brincolines
            SET activo = ?
            WHERE id = ?
        `, [
            nuevoEstado,
            id
        ]);

        await connection.commit();

        return regresar(
            res,
            nuevoEstado === 1
                ? 'Brincolín activado correctamente.'
                : 'Brincolín desactivado correctamente.',
            true
        );

    } catch (error) {
        if (connection) {
            try {
                await connection.rollback();
            } catch (e) {
                console.error(
                    'Error al revertir estado:',
                    e
                );
            }
        }

        console.error(
            'Error al cambiar estado del brincolín:',
            error
        );

        return regresar(
            res,
            'No se pudo actualizar el estado del brincolín.'
        );

    } finally {
        if (connection) {
            connection.release();
        }
    }
};