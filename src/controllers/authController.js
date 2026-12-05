const jwt = require('jsonwebtoken')
const bcryptjs = require('bcryptjs')
const conexion = require('../database/db')
const { promisify } = require('util')

// Registrar usuario
exports.register = async (req, res) => {
    try {
        const nombre = req.body.nombre
        const apellido = req.body.apellido // Capturamos el nuevo campo
        const username = req.body.username
        const password = req.body.password
        let rol = req.body.rol
        
        // Evitar que se registren administradores desde la web
        if(rol === 'admin') {
            rol = 'cajero'; 
        }

        let passHash = await bcryptjs.hash(password, 8)
        
        conexion.query('INSERT INTO usuarios SET ?', { username: username, nombre: nombre, apellido: apellido, password: passHash, rol: rol }, (error, results) => {
            if (error) { 
                console.log(error) 
            }
            res.redirect('/login')
        })
    } catch (error) {
        console.log(error)
    }
}

// Inicio de Sesión
exports.login = async (req, res) => {
    try {
        const username = req.body.username
        const password = req.body.password

        if (!username || !password) {
            res.render('login', {
                alert: true,
                alertTitle: "Advertencia",
                alertMessage: "Ingrese un correo y password",
                alertIcon: 'info',
                showConfirmButton: true,
                timer: false,
                ruta: 'login'
            })
        } else {
            conexion.query('SELECT * FROM usuarios WHERE username = ?', [username], async (error, results) => {
                if (results.length == 0 || ! (await bcryptjs.compare(password, results[0].password))) {
                    res.render('login', {
                        alert: true,
                        alertTitle: "Error",
                        alertMessage: "Usuario y/o Password incorrectos",
                        alertIcon: 'error',
                        showConfirmButton: true,
                        timer: false,
                        ruta: 'login'
                    })
                } else {
                    const id = results[0].id
                    const token = jwt.sign({ id: id }, process.env.JWT_SECRETO, {
                        expiresIn: process.env.JWT_TIEMPO_EXPIRA
                    })
                    
                    const cookiesOptions = {
                        expires: new Date(Date.now() + process.env.JWT_COOKIE_EXPIRES * 24 * 60 * 60 * 1000),
                        httpOnly: true
                    }
                    res.cookie('jwt', token, cookiesOptions)
                    return res.redirect('/')
                }
            })
        }
    } catch (error) {
        console.log(error)
    }
}

// Middleware de Autenticación
exports.isauthenticated = async (req, res, next) => {
    if (req.cookies?.jwt) {
        try {
            const decodificada = await promisify(jwt.verify)(req.cookies.jwt, process.env.JWT_SECRETO)
            conexion.query('SELECT * FROM usuarios WHERE id = ?', [decodificada.id], (error, results) => {
                if (!results || results.length === 0) {
                    return next()
                }
                req.usuario = results[0] 
                return next()
            })
        } catch (error) {
            console.log(error)
            return next()
        }
    } else {
        res.redirect('/login')
    }
}

// Actualizar perfil (Nombre y Apellido)
exports.updateName = async (req, res) => {
    try {
        const { nuevoNombre, nuevoApellido } = req.body;
        const userId = req.usuario.id; 

        if (!nuevoNombre || !nuevoApellido) {
            return res.redirect('/');
        }

        conexion.query('UPDATE usuarios SET nombre = ?, apellido = ? WHERE id = ?', [nuevoNombre, nuevoApellido, userId], (error, results) => {
            if (error) { console.log(error); }
            res.redirect('/');
        });
    } catch (error) {
        console.log(error);
        res.redirect('/');
    }
};

// Listar usuarios (incluye apellido)
exports.listUsers = (req, res) => {
    conexion.query('SELECT id, nombre, apellido, username, rol FROM usuarios', (error, results) => {
        if (error) {
            console.log(error);
            return res.redirect('/');
        }
        res.render('users', { usuarioActivo: req.usuario, users: results });
    });
};

// Actualizar usuario desde el administrador
exports.updateUser = (req, res) => {
    const id = req.params.id;
    const { nombre, apellido, username, rol } = req.body;
    
    conexion.query('UPDATE usuarios SET nombre = ?, apellido = ?, username = ?, rol = ? WHERE id = ?', [nombre, apellido, username, rol, id], (error, results) => {
        if (error) { console.log(error); }
        res.redirect('/users');
    });
};

// Eliminar usuario
exports.deleteUser = (req, res) => {
    const id = req.params.id;
    conexion.query('DELETE FROM usuarios WHERE id = ?', [id], (error, results) => {
        if (error) { console.log(error); }
        res.redirect('/users');
    });
};

// Cerrar Sesión
exports.logout = (req, res) => {
    res.clearCookie('jwt')
    return res.redirect('/login')
}