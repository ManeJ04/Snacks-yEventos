const jwt = require('jsonwebtoken')
const bcryptjs = require('bcryptjs')
const conexion = require('../database/db')
const { promisify } = require('util')

const ROLES = ['admin', 'cajero', 'cocina', 'repartidor']

// Verificar administrador
function esAdmin(req, res) {
    if (req.usuario?.rol !== 'admin' ||
        Number(req.usuario.activo) !== 1) {
        res.status(403).send('Acceso no autorizado')
        return false
    }

    return true
}

// Registrar usuario
exports.register = async (req, res) => {
    if (!esAdmin(req, res)) return

    try {
        const { nombre, apellido, username, password } = req.body
        let rol = req.body.rol

        if (!nombre || !apellido || !username || !password) {
            return res.status(400).send('Completa todos los campos')
        }

        if (!ROLES.includes(rol)) {
            return res.status(400).send('Rol inválido')
        }

        const passHash = await bcryptjs.hash(password, 8)

        conexion.query('INSERT INTO usuarios SET ?', {
            username,
            nombre,
            apellido,
            password: passHash,
            rol,
            activo: 1
        }, (error) => {
            if (error) {
                console.log(error)
                return res.status(400).send(
                    'No se pudo registrar el usuario'
                )
            }

            res.redirect('/users')
        })

    } catch (error) {
        console.log(error)
        res.status(500).send('Error al registrar usuario')
    }
}

// Inicio de sesión
exports.login = async (req, res) => {
    try {
        const { username, password } = req.body

        if (!username || !password) {
            return res.render('login', {
                alert: true,
                alertTitle: 'Advertencia',
                alertMessage: 'Ingrese usuario y contraseña',
                alertIcon: 'info',
                showConfirmButton: true,
                timer: false,
                ruta: 'login'
            })
        }

        const [results] = await conexion.promise().query(
            'SELECT * FROM usuarios WHERE username = ?',
            [username]
        )

        if (results.length === 0 ||
            !(await bcryptjs.compare(password, results[0].password))) {

            return res.render('login', {
                alert: true,
                alertTitle: 'Error',
                alertMessage: 'Usuario y/o contraseña incorrectos',
                alertIcon: 'error',
                showConfirmButton: true,
                timer: false,
                ruta: 'login'
            })
        }

        // Bloquear empleados dados de baja
        if (Number(results[0].activo) !== 1) {
            return res.render('login', {
                alert: true,
                alertTitle: 'Cuenta desactivada',
                alertMessage: 'Contacta al administrador del sistema',
                alertIcon: 'warning',
                showConfirmButton: true,
                timer: false,
                ruta: 'login'
            })
        }

        const id = results[0].id

        const token = jwt.sign(
            { id },
            process.env.JWT_SECRETO,
            {
                expiresIn: process.env.JWT_TIEMPO_EXPIRA
            }
        )

        const cookiesOptions = {
            expires: new Date(
                Date.now() +
                process.env.JWT_COOKIE_EXPIRES *
                24 * 60 * 60 * 1000
            ),
            httpOnly: true,
            sameSite: 'lax',
            secure: process.env.NODE_ENV === 'production'
        }

        res.cookie('jwt', token, cookiesOptions)

        return res.redirect('/')

    } catch (error) {
        console.log(error)
        return res.status(500).send('Error al iniciar sesión')
    }
}

// Middleware de autenticación
exports.isauthenticated = async (req, res, next) => {

    if (!req.cookies?.jwt) {
        return res.redirect('/login')
    }

    try {
        const decodificada = await promisify(jwt.verify)(
            req.cookies.jwt,
            process.env.JWT_SECRETO
        )

        const [results] = await conexion.promise().query(
            `SELECT id, nombre, apellido, username, rol, activo
             FROM usuarios
             WHERE id = ? AND activo = 1`,
            [decodificada.id]
        )

        if (results.length === 0) {
            res.clearCookie('jwt')
            return res.redirect('/login')
        }

        req.usuario = results[0]

        return next()

    } catch (error) {
        console.log(error)
        res.clearCookie('jwt')
        return res.redirect('/login')
    }
}

// Actualizar perfil
exports.updateName = async (req, res) => {
    try {
        const { nuevoNombre, nuevoApellido } = req.body
        const userId = req.usuario?.id

        if (!userId) {
            return res.redirect('/login')
        }

        if (!nuevoNombre || !nuevoApellido) {
            return res.redirect('/')
        }

        conexion.query(
            'UPDATE usuarios SET nombre = ?, apellido = ? WHERE id = ?',
            [nuevoNombre, nuevoApellido, userId],
            (error) => {
                if (error) console.log(error)

                res.redirect('/')
            }
        )

    } catch (error) {
        console.log(error)
        res.redirect('/')
    }
}

// Listar empleados
exports.listUsers = (req, res) => {
    if (!esAdmin(req, res)) return

    conexion.query(`
        SELECT id, nombre, apellido, username, rol,
               activo, creado_en
        FROM usuarios
        ORDER BY activo DESC, nombre ASC
    `, (error, results) => {

        if (error) {
            console.log(error)
            return res.redirect('/')
        }

        res.render('users', {
            usuarioActivo: req.usuario,
            users: results
        })
    })
}

// Actualizar empleado
exports.updateUser = (req, res) => {
    if (!esAdmin(req, res)) return

    const id = Number(req.params.id)
    const { nombre, apellido, username, rol } = req.body

    if (!Number.isSafeInteger(id) || id < 1 ||
        !nombre || !apellido || !username ||
        !ROLES.includes(rol)) {

        return res.status(400).send('Datos inválidos')
    }

    // Impedir que el administrador cambie su propio rol
    if (id === Number(req.usuario.id) && rol !== 'admin') {
        return res.status(400).send(
            'No puedes modificar tu propio rol de administrador'
        )
    }

    conexion.query(`
        UPDATE usuarios
        SET nombre = ?, apellido = ?, username = ?, rol = ?
        WHERE id = ?
    `, [nombre, apellido, username, rol, id], (error) => {

        if (error) {
            console.log(error)
            return res.status(400).send(
                'No se pudo actualizar el empleado'
            )
        }

        res.redirect('/users')
    })
}

// Dar de baja empleado
exports.deleteUser = (req, res) => {
    if (!esAdmin(req, res)) return

    const id = Number(req.params.id)

    if (!Number.isSafeInteger(id) || id < 1) {
        return res.status(400).send('Usuario inválido')
    }

    // Evitar que el administrador se dé de baja
    if (id === Number(req.usuario.id)) {
        return res.status(400).send(
            'No puedes dar de baja tu propia cuenta'
        )
    }

    conexion.query(
        'UPDATE usuarios SET activo = 0 WHERE id = ?',
        [id],
        (error) => {

            if (error) {
                console.log(error)
                return res.status(500).send(
                    'Error al dar de baja al empleado'
                )
            }

            res.redirect('/users')
        }
    )
}

// Reactivar empleado
exports.activateUser = (req, res) => {
    if (!esAdmin(req, res)) return

    const id = Number(req.params.id)

    if (!Number.isSafeInteger(id) || id < 1) {
        return res.status(400).send('Usuario inválido')
    }

    conexion.query(
        'UPDATE usuarios SET activo = 1 WHERE id = ?',
        [id],
        (error) => {

            if (error) {
                console.log(error)
                return res.status(500).send(
                    'Error al reactivar empleado'
                )
            }

            res.redirect('/users')
        }
    )
}

// Restablecer contraseña
exports.resetPassword = async (req, res) => {
    if (!esAdmin(req, res)) return

    try {
        const id = Number(req.params.id)
        const { password } = req.body

        if (!Number.isSafeInteger(id) || id < 1 ||
            typeof password !== 'string' ||
            password.length < 8 ||
            Buffer.byteLength(password, 'utf8') > 72) {

            return res.status(400).send(
                'La contraseña debe tener al menos 8 caracteres y máximo 72 bytes'
            )
        }

        const passHash = await bcryptjs.hash(password, 8)

        await conexion.promise().query(
            'UPDATE usuarios SET password = ? WHERE id = ?',
            [passHash, id]
        )

        res.redirect('/users')

    } catch (error) {
        console.log(error)
        res.status(500).send('Error al cambiar contraseña')
    }
}

// Cerrar sesión
exports.logout = (req, res) => {
    res.clearCookie('jwt')
    return res.redirect('/login')
}