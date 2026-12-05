
const conexion = require('../database/db');

const TAMANOS = ['chico', 'mediano', 'grande'];
const METODOS_PAGO = ['efectivo', 'tarjeta', 'transferencia'];
const CONCEPTOS_PAGO = ['renta', 'alimentos', 'garantia'];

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

function puedeReservar(req, res) {
    if (!['admin', 'cajero'].includes(req.usuario?.rol)) {
        res.status(403).send(
            'No tienes permiso para gestionar eventos.'
        );
        return false;
    }
    return true;
}

function idValido(valor) {
    const id = Number(valor);
    return Number.isSafeInteger(id) && id > 0;
}

function importeValido(valor) {
    const texto = String(valor ?? '').trim();

    if (!/^\d{1,8}(\.\d{1,2})?$/.test(texto)) {
        return null;
    }

    const numero = Number(texto);

    return Number.isFinite(numero)
        ? numero.toFixed(2)
        : null;
}

function aCentavos(valor) {
    const importe = importeValido(valor);

    if (importe === null) return null;

    return Math.round(Number(importe) * 100);
}

function aPesos(centavos) {
    return (centavos / 100).toFixed(2);
}

function errorDatos(mensaje, status = 400) {
    const error = new Error(mensaje);
    error.status = status;
    return error;
}

function regresar(res, ruta, mensaje, correcto = false) {
    const parametro = correcto ? 'ok' : 'error';

    return res.redirect(
        `${ruta}?${parametro}=${encodeURIComponent(mensaje)}`
    );
}

function rutaPagos(id) {
    return `/caja/eventos/${id}/pagos`;
}

function validarSalon(body) {
    const nombre = String(body.nombre || '').trim();
    const tamano = body.tamano;
    const capacidad = Number(body.capacidad_maxima);
    const precio = importeValido(body.precio_renta);
    const brincolines = Number(body.brincolines_incluidos);
    const descripcion = String(body.descripcion || '').trim();

    if (
        !nombre ||
        nombre.length > 100 ||
        !TAMANOS.includes(tamano) ||
        !Number.isSafeInteger(capacidad) ||
        capacidad < 1 ||
        capacidad > 10000 ||
        precio === null ||
        ![1, 2].includes(brincolines) ||
        descripcion.length > 300
    ) {
        return null;
    }

    return {
        nombre,
        tamano,
        capacidad_maxima: capacidad,
        precio_renta: precio,
        brincolines_incluidos: brincolines,
        descripcion
    };
}

function validarFechaHora(valor) {
    const texto = String(valor || '');

    const partes =
        /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/
            .exec(texto);

    if (!partes) return null;

    const [, anio, mes, dia, hora, minuto] = partes;

    const y = Number(anio);
    const m = Number(mes);
    const d = Number(dia);
    const h = Number(hora);
    const min = Number(minuto);

    if (
        y < 2000 ||
        y > 2100 ||
        m < 1 ||
        m > 12 ||
        h > 23 ||
        min > 59
    ) {
        return null;
    }

    const milisegundos =
        Date.UTC(y, m - 1, d, h, min);

    const fecha = new Date(milisegundos);

    if (
        fecha.getUTCFullYear() !== y ||
        fecha.getUTCMonth() + 1 !== m ||
        fecha.getUTCDate() !== d
    ) {
        return null;
    }

    return {
        mysql: `${anio}-${mes}-${dia} ${hora}:${minuto}:00`,
        tiempo: milisegundos,
        anio: y,
        mes: m,
        dia: d
    };
}

function validarFechaNacimiento(valor) {
    const texto = String(valor || '');

    const partes =
        /^(\d{4})-(\d{2})-(\d{2})$/.exec(texto);

    if (!partes) return null;

    const y = Number(partes[1]);
    const m = Number(partes[2]);
    const d = Number(partes[3]);

    const fecha = new Date(Date.UTC(y, m - 1, d));

    if (
        fecha.getUTCFullYear() !== y ||
        fecha.getUTCMonth() + 1 !== m ||
        fecha.getUTCDate() !== d
    ) {
        return null;
    }

    return {
        texto,
        anio: y,
        mes: m,
        dia: d
    };
}

function esMayorDeEdad(nacimiento, evento) {
    let edad = evento.anio - nacimiento.anio;

    if (
        evento.mes < nacimiento.mes ||
        (
            evento.mes === nacimiento.mes &&
            evento.dia < nacimiento.dia
        )
    ) {
        edad--;
    }

    return edad >= 18;
}

function telefonoValido(valor) {
    return /^[0-9+()\s-]{7,25}$/.test(valor);
}

// ==========================================
// TOTALES DE PAGOS
// ==========================================

// Se calculan los pagos netos:
// cobros menos devoluciones.
// Esto prepara la estructura para cuando
// implementemos los reembolsos del Sprint 4.

async function obtenerTotalesPagos(db, reservacionId) {
    const [filas] = await db.query(`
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
        garantia: 0
    };

    for (const fila of filas) {
        if (!(fila.concepto in totales)) {
            continue;
        }

        const cantidad = aCentavos(fila.monto);

        if (cantidad === null) {
            throw new Error(
                'Existe un pago con un importe inválido.'
            );
        }

        if (fila.movimiento === 'cobro') {
            totales[fila.concepto] += cantidad;

        } else if (fila.movimiento === 'devolucion') {
            totales[fila.concepto] -= cantidad;
        }
    }

    return totales;
}

// ==========================================
// 1. CATÁLOGO DE SALONES - ADMIN
// ==========================================

exports.getSalones = async (req, res) => {
    if (!esAdmin(req, res)) return;

    try {
        const [salones] = await conexion.promise().query(`
            SELECT *
            FROM salones_evento
            ORDER BY activo DESC, tamano, nombre
        `);

        return res.render('admin_salones', {
            usuario: req.usuario,
            salones,
            mensaje: req.query.ok || '',
            error: req.query.error || ''
        });

    } catch (error) {
        console.error(
            'Error al consultar salones:',
            error
        );

        return res.status(500).send(
            'No se pudo cargar el catálogo de salones.'
        );
    }
};

// ==========================================
// 2. CREAR SALÓN
// ==========================================

exports.crearSalon = async (req, res) => {
    if (!esAdmin(req, res)) return;

    const datos = validarSalon(req.body);

    if (!datos) {
        return regresar(
            res,
            '/admin/salones',
            'Revisa los datos, capacidad, precio y brincolines.'
        );
    }

    try {
        await conexion.promise().query(`
            INSERT INTO salones_evento
                (nombre, tamano, capacidad_maxima,
                 precio_renta, brincolines_incluidos,
                 descripcion, activo)
            VALUES (?, ?, ?, ?, ?, ?, 1)
        `, [
            datos.nombre,
            datos.tamano,
            datos.capacidad_maxima,
            datos.precio_renta,
            datos.brincolines_incluidos,
            datos.descripcion
        ]);

        return regresar(
            res,
            '/admin/salones',
            'Salón registrado correctamente.',
            true
        );

    } catch (error) {
        console.error(
            'Error al crear salón:',
            error
        );

        return regresar(
            res,
            '/admin/salones',
            error.code === 'ER_DUP_ENTRY'
                ? 'Ya existe un salón con ese nombre.'
                : 'No se pudo registrar el salón.'
        );
    }
};

// ==========================================
// 3. EDITAR SALÓN
// ==========================================

exports.editarSalon = async (req, res) => {
    if (!esAdmin(req, res)) return;

    const id = Number(req.params.id);
    const datos = validarSalon(req.body);

    if (!idValido(id) || !datos) {
        return regresar(
            res,
            '/admin/salones',
            'Datos de edición inválidos.'
        );
    }

    try {
        const db = conexion.promise();

        const [ocupacion] = await db.query(`
            SELECT MAX(cantidad_personas)
                AS maximo_reservado
            FROM reservaciones_evento
            WHERE salon_id = ?
              AND estado NOT IN (
                  'cancelada',
                  'finalizada'
              )
        `, [id]);

        const maximoReservado =
            Number(ocupacion[0].maximo_reservado || 0);

        if (datos.capacidad_maxima < maximoReservado) {
            return regresar(
                res,
                '/admin/salones',
                `No puedes reducir la capacidad por debajo de ` +
                `${maximoReservado} personas; ya existe una reservación.`
            );
        }

        const [resultado] = await db.query(`
            UPDATE salones_evento
            SET nombre = ?,
                tamano = ?,
                capacidad_maxima = ?,
                precio_renta = ?,
                brincolines_incluidos = ?,
                descripcion = ?
            WHERE id = ?
        `, [
            datos.nombre,
            datos.tamano,
            datos.capacidad_maxima,
            datos.precio_renta,
            datos.brincolines_incluidos,
            datos.descripcion,
            id
        ]);

        if (resultado.affectedRows === 0) {
            return regresar(
                res,
                '/admin/salones',
                'Salón no encontrado.'
            );
        }

        return regresar(
            res,
            '/admin/salones',
            'Datos del salón actualizados.',
            true
        );

    } catch (error) {
        console.error(
            'Error al editar salón:',
            error
        );

        return regresar(
            res,
            '/admin/salones',
            error.code === 'ER_DUP_ENTRY'
                ? 'El nombre ya pertenece a otro salón.'
                : 'No se pudo actualizar el salón.'
        );
    }
};

// ==========================================
// 4. ACTIVAR O DESACTIVAR SALÓN
// ==========================================

exports.cambiarEstadoSalon = async (req, res) => {
    if (!esAdmin(req, res)) return;

    const id = Number(req.params.id);

    if (!idValido(id)) {
        return regresar(
            res,
            '/admin/salones',
            'ID de salón inválido.'
        );
    }

    try {
        const [resultado] = await conexion.promise().query(`
            UPDATE salones_evento
            SET activo = IF(activo = 1, 0, 1)
            WHERE id = ?
        `, [id]);

        if (resultado.affectedRows === 0) {
            return regresar(
                res,
                '/admin/salones',
                'Salón no encontrado.'
            );
        }

        return regresar(
            res,
            '/admin/salones',
            'Estado del salón actualizado.',
            true
        );

    } catch (error) {
        console.error(
            'Error al cambiar estado:',
            error
        );

        return regresar(
            res,
            '/admin/salones',
            'No se pudo modificar el estado del salón.'
        );
    }
};

// ==========================================
// 5. PANTALLA DE RESERVACIONES
// ==========================================

exports.getEventos = async (req, res) => {
    if (!puedeReservar(req, res)) return;

    try {
        const db = conexion.promise();

        const [salones] = await db.query(`
            SELECT *
            FROM salones_evento
            WHERE activo = 1
            ORDER BY tamano, nombre
        `);

        const [paquetes] = await db.query(`
            SELECT *
            FROM paquetes_evento
            WHERE activo = 1
            ORDER BY id
        `);

        const [reservaciones] = await db.query(`
            SELECT
                r.id,
                r.cliente_nombre,
                r.cantidad_personas,
                r.estado,
                r.precio_total,
                s.nombre AS salon_nombre,
                p.nombre AS paquete_nombre,

                DATE_FORMAT(
                    r.inicio, '%d/%m/%Y %H:%i'
                ) AS inicio_texto,

                DATE_FORMAT(
                    r.fin, '%d/%m/%Y %H:%i'
                ) AS fin_texto

            FROM reservaciones_evento r

            INNER JOIN salones_evento s
                ON s.id = r.salon_id

            INNER JOIN paquetes_evento p
                ON p.id = r.paquete_id

            ORDER BY r.inicio DESC, r.id DESC
            LIMIT 100
        `);

        return res.render('caja_eventos', {
            usuario: req.usuario,
            salones,
            paquetes,
            reservaciones,
            mensaje: req.query.ok || '',
            error: req.query.error || ''
        });

    } catch (error) {
        console.error(
            'Error al consultar eventos:',
            error
        );

        return res.status(500).send(
            'No se pudo cargar el módulo de reservaciones.'
        );
    }
};

// ==========================================
// 6. CONSULTAR DISPONIBILIDAD
// ==========================================

exports.getDisponibilidad = async (req, res) => {
    if (!['admin', 'cajero'].includes(req.usuario?.rol)) {
        return res.status(403).json({
            ok: false,
            error: 'Acceso denegado.'
        });
    }

    const salonId = Number(req.query.salon_id);
    const fecha = String(req.query.fecha || '');

    if (
        !idValido(salonId) ||
        !validarFechaNacimiento(fecha)
    ) {
        return res.status(400).json({
            ok: false,
            error:
                'Selecciona un salón y una fecha válidos.'
        });
    }

    try {
        const [ocupaciones] = await conexion.promise().query(`
            SELECT
                r.id,
                r.estado,

                DATE_FORMAT(
                    r.inicio, '%d/%m/%Y %H:%i'
                ) AS inicio,

                DATE_FORMAT(
                    r.fin, '%d/%m/%Y %H:%i'
                ) AS fin

            FROM reservaciones_evento r

            WHERE r.salon_id = ?
              AND r.estado <> 'cancelada'
              AND r.inicio < DATE_ADD(?, INTERVAL 1 DAY)
              AND r.fin > ?

            ORDER BY r.inicio
        `, [
            salonId,
            fecha,
            fecha
        ]);

        res.set('Cache-Control', 'no-store');

        return res.json({
            ok: true,
            ocupaciones
        });

    } catch (error) {
        console.error(
            'Error al consultar disponibilidad:',
            error
        );

        return res.status(500).json({
            ok: false,
            error: 'No se pudo consultar la disponibilidad.'
        });
    }
};

// ==========================================
// 7. REGISTRAR RESERVACIÓN
// ==========================================

exports.crearReservacion = async (req, res) => {
    if (!puedeReservar(req, res)) return;

    let connection;

    try {
        const salonId = Number(req.body.salon_id);
        const paqueteId = Number(req.body.paquete_id);
        const personas = Number(req.body.cantidad_personas);

        const cliente = String(
            req.body.cliente_nombre || ''
        ).trim();

        const clienteTelefono = String(
            req.body.cliente_telefono || ''
        ).trim();

        const responsable = String(
            req.body.responsable_nombre || ''
        ).trim();

        const responsableTelefono = String(
            req.body.responsable_telefono || ''
        ).trim();

        const inicio = validarFechaHora(req.body.inicio);
        const fin = validarFechaHora(req.body.fin);

        const nacimiento = validarFechaNacimiento(
            req.body.responsable_fecha_nacimiento
        );

        const observaciones = String(
            req.body.observaciones || ''
        ).trim();

        if (!idValido(salonId) || !idValido(paqueteId)) {
            throw errorDatos(
                'Selecciona salón y paquete.'
            );
        }

        if (
            !cliente ||
            cliente.length > 120 ||
            !responsable ||
            responsable.length > 120 ||
            !telefonoValido(clienteTelefono) ||
            !telefonoValido(responsableTelefono)
        ) {
            throw errorDatos(
                'Revisa los nombres y teléfonos ' +
                'del cliente y responsable.'
            );
        }

        if (
            !Number.isSafeInteger(personas) ||
            personas < 1
        ) {
            throw errorDatos(
                'Cantidad de personas inválida.'
            );
        }

        if (
            !inicio ||
            !fin ||
            fin.tiempo <= inicio.tiempo
        ) {
            throw errorDatos(
                'La fecha final debe ser posterior a la inicial.'
            );
        }

        if (
            !nacimiento ||
            !esMayorDeEdad(nacimiento, inicio)
        ) {
            throw errorDatos(
                'El adulto responsable debe tener ' +
                'al menos 18 años.'
            );
        }

        if (req.body.reglamento_aceptado !== '1') {
            throw errorDatos(
                'Debes confirmar la aceptación del reglamento.'
            );
        }

        if (observaciones.length > 2000) {
            throw errorDatos(
                'Las observaciones son demasiado largas.'
            );
        }

        connection =
            await conexion.promise().getConnection();

        await connection.beginTransaction();

        // Bloqueo para evitar doble reservación
        // simultánea del mismo salón.
        const [salones] = await connection.query(`
            SELECT
                id,
                capacidad_maxima,
                precio_renta

            FROM salones_evento

            WHERE id = ?
              AND activo = 1

            FOR UPDATE
        `, [salonId]);

        if (salones.length === 0) {
            throw errorDatos(
                'El salón no existe o está desactivado.'
            );
        }

        const salon = salones[0];

        if (personas > Number(salon.capacidad_maxima)) {
            throw errorDatos(
                `El salón admite máximo ` +
                `${salon.capacidad_maxima} personas.`
            );
        }

        const [paquetes] = await connection.query(`
            SELECT id, con_alimentos
            FROM paquetes_evento
            WHERE id = ?
              AND activo = 1
        `, [paqueteId]);

        if (paquetes.length === 0) {
            throw errorDatos(
                'Paquete no disponible.'
            );
        }

        const conAlimentos =
            Number(paquetes[0].con_alimentos) === 1;

        let precioAlimentos = '0.00';
        let horaAlimentos = null;

        if (conAlimentos) {
            precioAlimentos = importeValido(
                req.body.precio_alimentos
            );

            const entrega = validarFechaHora(
                req.body.hora_entrega_alimentos
            );

            if (
                precioAlimentos === null ||
                Number(precioAlimentos) <= 0
            ) {
                throw errorDatos(
                    'Ingresa el precio acordado ' +
                    'de los alimentos.'
                );
            }

            if (
                !entrega ||
                entrega.tiempo < inicio.tiempo ||
                entrega.tiempo > fin.tiempo
            ) {
                throw errorDatos(
                    'La entrega de alimentos debe ' +
                    'estar dentro del horario del evento.'
                );
            }

            horaAlimentos = entrega.mysql;
        }

        const [conflictos] = await connection.query(`
            SELECT id
            FROM reservaciones_evento

            WHERE salon_id = ?
              AND estado <> 'cancelada'
              AND inicio < ?
              AND fin > ?

            LIMIT 1
        `, [
            salonId,
            fin.mysql,
            inicio.mysql
        ]);

        if (conflictos.length > 0) {
            throw errorDatos(
                'El salón ya está reservado en ese horario.'
            );
        }

        const [resultado] = await connection.query(`
            INSERT INTO reservaciones_evento
                (
                    salon_id,
                    paquete_id,
                    cliente_nombre,
                    cliente_telefono,
                    responsable_nombre,
                    responsable_telefono,
                    responsable_fecha_nacimiento,
                    cantidad_personas,
                    inicio,
                    fin,
                    hora_entrega_alimentos,
                    precio_renta,
                    precio_alimentos,
                    estado,
                    reglamento_aceptado,
                    observaciones,
                    registrado_por
                )
            VALUES (
                ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
                'pendiente', 1, ?, ?
            )
        `, [
            salonId,
            paqueteId,
            cliente,
            clienteTelefono,
            responsable,
            responsableTelefono,
            nacimiento.texto,
            personas,
            inicio.mysql,
            fin.mysql,
            horaAlimentos,
            salon.precio_renta,
            precioAlimentos,
            observaciones || null,
            req.usuario.id
        ]);

        // Crear registro inicial del depósito.
        await connection.query(`
            INSERT INTO depositos_evento
                (
                    reservacion_id,
                    monto_requerido,
                    estado
                )
            VALUES (?, 0.00, 'pendiente')
        `, [resultado.insertId]);

        await connection.commit();

        return regresar(
            res,
            '/caja/eventos',
            `Reservación #${resultado.insertId} registrada. ` +
            'Está pendiente de pagos y confirmación.',
            true
        );

    } catch (error) {
        if (connection) {
            try {
                await connection.rollback();
            } catch (e) {
                console.error(
                    'Error al revertir reservación:',
                    e
                );
            }
        }

        console.error(
            'Error al registrar reservación:',
            error
        );

        return regresar(
            res,
            '/caja/eventos',
            error.status
                ? error.message
                : 'No se pudo registrar la reservación.'
        );

    } finally {
        if (connection) {
            connection.release();
        }
    }
};

// ==========================================
// 8. MOSTRAR PAGOS DE UNA RESERVACIÓN
// ==========================================

exports.getPagos = async (req, res) => {
    if (!puedeReservar(req, res)) return;

    const id = Number(req.params.id);

    if (!idValido(id)) {
        return regresar(
            res,
            '/caja/eventos',
            'ID de reservación inválido.'
        );
    }

    try {
        const db = conexion.promise();

        const [reservaciones] = await db.query(`
            SELECT
                r.*,
                s.nombre AS salon_nombre,
                p.nombre AS paquete_nombre,
                p.con_alimentos,

                DATE_FORMAT(
                    r.inicio, '%d/%m/%Y %H:%i'
                ) AS inicio_texto,

                DATE_FORMAT(
                    r.fin, '%d/%m/%Y %H:%i'
                ) AS fin_texto

            FROM reservaciones_evento r

            INNER JOIN salones_evento s
                ON s.id = r.salon_id

            INNER JOIN paquetes_evento p
                ON p.id = r.paquete_id

            WHERE r.id = ?
        `, [id]);

        if (reservaciones.length === 0) {
            return regresar(
                res,
                '/caja/eventos',
                'Reservación no encontrada.'
            );
        }

        const reserva = reservaciones[0];

        const [depositos] = await db.query(`
            SELECT *
            FROM depositos_evento
            WHERE reservacion_id = ?
        `, [id]);

        const deposito = depositos[0] || {
            monto_requerido: '0.00',
            estado: 'pendiente',
            monto_retenido: '0.00',
            cargo_adicional: '0.00'
        };

        const [pagos] = await db.query(`
            SELECT
                pe.id,
                pe.movimiento,
                pe.concepto,
                pe.metodo_pago,
                pe.monto,
                pe.nombre_pagador,

                DATE_FORMAT(
                    pe.fecha_movimiento,
                    '%d/%m/%Y %H:%i'
                ) AS fecha_texto,

                u.nombre AS empleado_nombre

            FROM pagos_evento pe

            LEFT JOIN usuarios u
                ON u.id = pe.registrado_por

            WHERE pe.reservacion_id = ?

            ORDER BY pe.id DESC
        `, [id]);

        const pagado = await obtenerTotalesPagos(db, id);

        const requeridos = {
            renta: aCentavos(reserva.precio_renta),
            alimentos: aCentavos(reserva.precio_alimentos),
            garantia: aCentavos(deposito.monto_requerido)
        };

        const pendientes = {
            renta: Math.max(
                0,
                requeridos.renta - pagado.renta
            ),

            alimentos: Math.max(
                0,
                requeridos.alimentos - pagado.alimentos
            ),

            garantia: Math.max(
                0,
                requeridos.garantia - pagado.garantia
            )
        };

        const puedeConfirmar =
            reserva.estado === 'pendiente' &&
            requeridos.garantia > 0 &&
            pendientes.renta === 0 &&
            pendientes.alimentos === 0 &&
            pendientes.garantia === 0;

        res.set('Cache-Control', 'no-store');

        return res.render('evento_pagos', {
            usuario: req.usuario,
            reserva,
            deposito,
            pagos,
            pagado,
            requeridos,
            pendientes,
            puedeConfirmar,
            mensaje: req.query.ok || '',
            error: req.query.error || ''
        });

    } catch (error) {
        console.error(
            'Error al consultar pagos:',
            error
        );

        return res.status(500).send(
            'No se pudieron consultar los pagos.'
        );
    }
};

// ==========================================
// 9. ESTABLECER DEPÓSITO DE GARANTÍA
// SOLO ADMINISTRADOR
// ==========================================

exports.configurarGarantia = async (req, res) => {
    if (!esAdmin(req, res)) return;

    const id = Number(req.params.id);

    if (!idValido(id)) {
        return res.status(400).send(
            'ID de reservación inválido.'
        );
    }

    const monto = aCentavos(
        req.body.monto_requerido
    );

    if (monto === null || monto <= 0) {
        return regresar(
            res,
            rutaPagos(id),
            'La garantía requerida debe ser mayor que cero.'
        );
    }

    let connection;

    try {
        connection =
            await conexion.promise().getConnection();

        await connection.beginTransaction();

        // Todas las operaciones monetarias bloquean
        // primero la reservación para evitar conflictos.
        const [reservaciones] = await connection.query(`
            SELECT id, estado
            FROM reservaciones_evento
            WHERE id = ?
            FOR UPDATE
        `, [id]);

        if (reservaciones.length === 0) {
            throw errorDatos(
                'Reservación no encontrada.',
                404
            );
        }

        if (reservaciones[0].estado !== 'pendiente') {
            throw errorDatos(
                'La garantía solo se configura mientras ' +
                'la reservación está pendiente.'
            );
        }

        const [depositos] = await connection.query(`
            SELECT id, monto_requerido, estado
            FROM depositos_evento
            WHERE reservacion_id = ?
            FOR UPDATE
        `, [id]);

        if (!depositos.length) {
            throw errorDatos(
                'No existe el registro del depósito.'
            );
        }

        const totales =
            await obtenerTotalesPagos(connection, id);

        // Si ya recibió abonos de garantía, no
        // modificar el importe requerido.
        if (totales.garantia !== 0) {
            throw errorDatos(
                'No puedes cambiar la garantía porque ' +
                'ya tiene movimientos registrados.'
            );
        }

        await connection.query(`
            UPDATE depositos_evento

            SET monto_requerido = ?,
                estado = 'pendiente',
                monto_retenido = 0.00,
                cargo_adicional = 0.00

            WHERE reservacion_id = ?
        `, [
            aPesos(monto),
            id
        ]);

        await connection.commit();

        return regresar(
            res,
            rutaPagos(id),
            'Depósito de garantía configurado correctamente.',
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
            'Error al configurar garantía:',
            error
        );

        return regresar(
            res,
            rutaPagos(id),
            error.status
                ? error.message
                : 'No se pudo configurar la garantía.'
        );

    } finally {
        if (connection) connection.release();
    }
};

// ==========================================
// 10. REGISTRAR PAGO DE EVENTO
// ADMINISTRADOR O CAJERO
// ==========================================

exports.registrarPago = async (req, res) => {
    if (!puedeReservar(req, res)) return;

    const id = Number(req.params.id);

    if (!idValido(id)) {
        return res.status(400).send(
            'ID de reservación inválido.'
        );
    }

    const concepto = String(
        req.body.concepto || ''
    );

    const metodo = String(
        req.body.metodo_pago || ''
    );

    const pagador = String(
        req.body.nombre_pagador || ''
    ).trim();

    const monto = aCentavos(req.body.monto);

    if (!CONCEPTOS_PAGO.includes(concepto)) {
        return regresar(
            res,
            rutaPagos(id),
            'Concepto de pago no permitido.'
        );
    }

    if (!METODOS_PAGO.includes(metodo)) {
        return regresar(
            res,
            rutaPagos(id),
            'Selecciona un método de pago válido.'
        );
    }

    if (
        !pagador ||
        pagador.length > 120 ||
        monto === null ||
        monto <= 0
    ) {
        return regresar(
            res,
            rutaPagos(id),
            'Verifica el pagador y el importe del pago.'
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
                precio_renta,
                precio_alimentos

            FROM reservaciones_evento

            WHERE id = ?
            FOR UPDATE
        `, [id]);

        if (reservaciones.length === 0) {
            throw errorDatos(
                'Reservación no encontrada.',
                404
            );
        }

        const reserva = reservaciones[0];

        if (reserva.estado !== 'pendiente') {
            throw errorDatos(
                'Solo se pueden registrar estos pagos ' +
                'en reservaciones pendientes.'
            );
        }

        const [depositos] = await connection.query(`
            SELECT
                monto_requerido,
                estado
            FROM depositos_evento
            WHERE reservacion_id = ?
            FOR UPDATE
        `, [id]);

        if (!depositos.length) {
            throw errorDatos(
                'No existe el depósito de garantía.'
            );
        }

        const deposito = depositos[0];

        const limites = {
            renta: aCentavos(reserva.precio_renta),
            alimentos: aCentavos(reserva.precio_alimentos),
            garantia: aCentavos(deposito.monto_requerido)
        };

        // El concepto debe tener un costo configurado.
        if (limites[concepto] <= 0) {
            throw errorDatos(
                concepto === 'garantia'
                    ? 'El administrador debe configurar ' +
                      'primero el depósito de garantía.'
                    : 'Esta reservación no requiere ' +
                      `un pago por ${concepto}.`
            );
        }

        const pagado =
            await obtenerTotalesPagos(connection, id);

        const pendiente =
            limites[concepto] - pagado[concepto];

        if (pendiente <= 0) {
            throw errorDatos(
                'Este concepto ya está totalmente pagado.'
            );
        }

        if (monto > pendiente) {
            throw errorDatos(
                `El pago supera el saldo pendiente. ` +
                `Máximo permitido: $${aPesos(pendiente)}.`
            );
        }

        // Guardar movimiento en el historial.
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

            VALUES (?, 'cobro', ?, ?, ?, ?, ?)
        `, [
            id,
            concepto,
            metodo,
            aPesos(monto),
            pagador,
            req.usuario.id
        ]);

        // Si se terminó de cubrir la garantía,
        // registrar su estado como recibida.
        if (
            concepto === 'garantia' &&
            pagado.garantia + monto === limites.garantia
        ) {
            await connection.query(`
                UPDATE depositos_evento
                SET estado = 'recibido'
                WHERE reservacion_id = ?
            `, [id]);
        }

        await connection.commit();

        return regresar(
            res,
            rutaPagos(id),
            `Pago de $${aPesos(monto)} registrado ` +
            `correctamente para ${concepto}.`,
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
            'Error al registrar pago:',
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
// 11. CONFIRMAR RESERVACIÓN PAGADA
// ==========================================

exports.confirmarReservacion = async (req, res) => {
    if (!puedeReservar(req, res)) return;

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
                precio_renta,
                precio_alimentos

            FROM reservaciones_evento

            WHERE id = ?
            FOR UPDATE
        `, [id]);

        if (reservaciones.length === 0) {
            throw errorDatos(
                'Reservación no encontrada.',
                404
            );
        }

        const reserva = reservaciones[0];

        if (reserva.estado !== 'pendiente') {
            throw errorDatos(
                'Solo se pueden confirmar reservaciones pendientes.'
            );
        }

        const [depositos] = await connection.query(`
            SELECT monto_requerido
            FROM depositos_evento
            WHERE reservacion_id = ?
            FOR UPDATE
        `, [id]);

        if (depositos.length === 0) {
            throw errorDatos(
                'No existe el registro del depósito.'
            );
        }

        const requeridos = {
            renta: aCentavos(reserva.precio_renta),
            alimentos: aCentavos(reserva.precio_alimentos),
            garantia: aCentavos(depositos[0].monto_requerido)
        };

        if (requeridos.garantia <= 0) {
            throw errorDatos(
                'El administrador debe configurar primero ' +
                'el depósito de garantía.'
            );
        }

        const pagado =
            await obtenerTotalesPagos(connection, id);

        const conceptos = [
            'renta',
            'alimentos',
            'garantia'
        ];

        for (const concepto of conceptos) {
            if (pagado[concepto] !== requeridos[concepto]) {
                const faltante = Math.max(
                    0,
                    requeridos[concepto] - pagado[concepto]
                );

                throw errorDatos(
                    `No puedes confirmar la reservación. ` +
                    `Faltan $${aPesos(faltante)} de ${concepto}.`
                );
            }
        }

        const [resultado] = await connection.query(`
            UPDATE reservaciones_evento
            SET estado = 'confirmada'
            WHERE id = ?
              AND estado = 'pendiente'
        `, [id]);

        if (resultado.affectedRows !== 1) {
            throw errorDatos(
                'La reservación cambió de estado.',
                409
            );
        }

        await connection.query(`
            UPDATE depositos_evento
            SET estado = 'recibido'
            WHERE reservacion_id = ?
        `, [id]);

        await connection.commit();

        return regresar(
            res,
            rutaPagos(id),
            'Reservación confirmada correctamente. ' +
            'La renta, los alimentos contratados y la garantía ' +
            'han quedado cubiertos.',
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
            'Error al confirmar reservación:',
            error
        );

        return regresar(
            res,
            rutaPagos(id),
            error.status
                ? error.message
                : 'No se pudo confirmar la reservación.'
        );

    } finally {
        if (connection) connection.release();
    }
};
