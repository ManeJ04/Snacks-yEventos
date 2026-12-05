const mysql = require('mysql2');

const conexion = mysql.createPool({
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT) || 3307,
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME || 'snacks_y_eventos',
    waitForConnections: true,
    connectionLimit: 10
});

// Comprobar conexión al iniciar
conexion.getConnection((error, connection) => {
    if (error) {
        console.error('Error de conexión con MySQL:', error.message);
        return;
    }

    console.log('Base de datos conectada correctamente');
    connection.release();
});

module.exports = conexion;