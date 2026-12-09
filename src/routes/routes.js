const express = require('express');
const router = express.Router();

const authController = require('../controllers/authController');
const adminController = require('../controllers/adminController');
const ventaController = require('../controllers/ventaController');
const cocinaController = require('../controllers/cocinaController');

const eventosController = require(
    '../controllers/eventosController'
);

const controlEventosController = require(
    '../controllers/controlEventosController'
);

const brincolinesController = require(
    '../controllers/brincolinesController'
);

const rentasBrincolinesController = require(
    '../controllers/rentasBrincolinesController'
);

const pagosBrincolinesController = require(
    '../controllers/pagosBrincolinesController'
);

const incidenciasBrincolinesController = require(
    '../controllers/incidenciasBrincolinesController'
);

// SPRINT 6
const cajaController = require(
    '../controllers/cajaController'
);

// PAQUETES DE ALIMENTOS
const paquetesEventosController = require(
    '../controllers/paquetesEventosController'
);

// ==========================================
// RUTAS PRINCIPALES
// ==========================================

router.get(
    '/',
    authController.isauthenticated,
    (req, res) => {
        if (!req.usuario) {
            return res.redirect('/login');
        }

        res.render('index', {
            usuario: req.usuario
        });
    }
);

router.get('/login', (req, res) => {
    res.render('login', {
        alert: false
    });
});

router.get(
    '/register',
    authController.isauthenticated,
    (req, res) => {
        if (req.usuario?.rol !== 'admin') {
            return res.status(403).send('Acceso no autorizado');
        }

        return res.redirect('/users#nuevoEmpleado');
    }
);

// ==========================================
// AUTENTICACIÓN
// ==========================================

router.post(
    '/register',
    authController.isauthenticated,
    authController.register
);

router.post(
    '/login',
    authController.login
);

router.get(
    '/logout',
    authController.logout
);

router.post(
    '/actualizar',
    authController.isauthenticated,
    authController.updateName
);

// ==========================================
// ADMINISTRACIÓN DE USUARIOS
// ==========================================

router.get(
    '/users',
    authController.isauthenticated,
    authController.listUsers
);

router.post(
    '/update-user/:id',
    authController.isauthenticated,
    authController.updateUser
);

router.post(
    '/delete-user/:id',
    authController.isauthenticated,
    authController.deleteUser
);

router.post(
    '/activate-user/:id',
    authController.isauthenticated,
    authController.activateUser
);

router.post(
    '/reset-password/:id',
    authController.isauthenticated,
    authController.resetPassword
);

// ==========================================
// ADMINISTRACIÓN DE MESAS
// ==========================================

router.get(
    '/admin/mesas',
    authController.isauthenticated,
    adminController.getMesas
);

router.post(
    '/admin/mesas/add',
    authController.isauthenticated,
    adminController.addMesa
);

router.get(
    '/admin/mesas/delete/:id',
    authController.isauthenticated,
    adminController.deleteMesa
);

// ==========================================
// ADMINISTRACIÓN DE PRODUCTOS
// ==========================================

router.get(
    '/admin/productos',
    authController.isauthenticated,
    adminController.getProductos
);

router.post(
    '/admin/productos/add',
    authController.isauthenticated,
    adminController.addProducto
);

router.get(
    '/admin/productos/delete/:id',
    authController.isauthenticated,
    adminController.deleteProducto
);

router.post(
    '/admin/productos/editar/:id',
    authController.isauthenticated,
    adminController.editProducto
);

// ==========================================
// ADMINISTRACIÓN DE INGREDIENTES
// ==========================================

router.get(
    '/admin/ingredientes',
    authController.isauthenticated,
    adminController.getIngredientes
);

router.post(
    '/admin/ingredientes/add',
    authController.isauthenticated,
    adminController.addIngrediente
);

router.get(
    '/admin/ingredientes/delete/:id',
    authController.isauthenticated,
    adminController.deleteIngrediente
);

router.post(
    '/admin/ingredientes/rapido',
    authController.isauthenticated,
    adminController.addIngredienteRapido
);

router.post(
    '/admin/ingredientes/editar/:id',
    authController.isauthenticated,
    adminController.editIngrediente
);

// ==========================================
// SPRINT 2 - PUNTO DE VENTA
// ==========================================

router.get(
    '/caja/nueva-orden',
    authController.isauthenticated,
    ventaController.getNuevaOrden
);

router.post(
    '/caja/ordenes',
    authController.isauthenticated,
    ventaController.crearOrden
);

router.get(
    '/caja/ordenes/:id/ticket',
    authController.isauthenticated,
    ventaController.generarTicket
);

// ==========================================
// SPRINT 3 - COCINA
// ==========================================

router.get(
    '/cocina',
    authController.isauthenticated,
    cocinaController.getCocina
);

router.get(
    '/cocina/comandas',
    authController.isauthenticated,
    cocinaController.getComandas
);

router.post(
    '/cocina/detalles/:id/estado',
    authController.isauthenticated,
    cocinaController.cambiarEstado
);

router.post(
    '/cocina/detalles/:id/cancelar',
    authController.isauthenticated,
    cocinaController.cancelarDetalle
);

// ==========================================
// SPRINT 3 - SUPERVISIÓN ADMINISTRATIVA
// ==========================================

router.get(
    '/admin/ordenes',
    authController.isauthenticated,
    cocinaController.getAdminOrdenes
);

router.post(
    '/admin/ordenes/:id/cancelar',
    authController.isauthenticated,
    cocinaController.cancelarOrden
);

// ==========================================
// SPRINT 3 - REPARTIDOR
// ==========================================

router.get(
    '/repartidor',
    authController.isauthenticated,
    cocinaController.getRepartidor
);

router.get(
    '/repartidor/ordenes',
    authController.isauthenticated,
    cocinaController.getEntregas
);

router.post(
    '/repartidor/ordenes/:id/entregar',
    authController.isauthenticated,
    cocinaController.entregarOrden
);

// ==========================================
// SPRINT 4 - SALONES
// ==========================================

router.get(
    '/admin/salones',
    authController.isauthenticated,
    eventosController.getSalones
);

router.post(
    '/admin/salones/add',
    authController.isauthenticated,
    eventosController.crearSalon
);

router.post(
    '/admin/salones/:id/editar',
    authController.isauthenticated,
    eventosController.editarSalon
);

router.post(
    '/admin/salones/:id/estado',
    authController.isauthenticated,
    eventosController.cambiarEstadoSalon
);

// ==========================================
// ADMINISTRACIÓN DE PAQUETES DE ALIMENTOS
// ==========================================

// Consultar paquetes
router.get(
    '/admin/eventos/paquetes',
    authController.isauthenticated,
    paquetesEventosController.getPaquetes
);

// Registrar paquete
router.post(
    '/admin/eventos/paquetes/nuevo',
    authController.isauthenticated,
    paquetesEventosController.crearPaquete
);

// Editar paquete
router.post(
    '/admin/eventos/paquetes/:id/editar',
    authController.isauthenticated,
    paquetesEventosController.editarPaquete
);

// Activar o desactivar paquete
router.post(
    '/admin/eventos/paquetes/:id/estado',
    authController.isauthenticated,
    paquetesEventosController.cambiarEstadoPaquete
);

// Eliminar paquete
router.post(
    '/admin/eventos/paquetes/:id/eliminar',
    authController.isauthenticated,
    paquetesEventosController.eliminarPaquete
);

// ==========================================
// SPRINT 4 - RESERVACIONES
// ==========================================

router.get(
    '/caja/eventos',
    authController.isauthenticated,
    eventosController.getEventos
);

router.get(
    '/caja/eventos/disponibilidad',
    authController.isauthenticated,
    eventosController.getDisponibilidad
);

router.post(
    '/caja/eventos/reservar',
    authController.isauthenticated,
    eventosController.crearReservacion
);

// ==========================================
// SPRINT 4 - PAGOS DE EVENTOS
// ==========================================

router.get(
    '/caja/eventos/:id/pagos',
    authController.isauthenticated,
    eventosController.getPagos
);

router.post(
    '/caja/eventos/:id/pagos',
    authController.isauthenticated,
    eventosController.registrarPago
);

router.post(
    '/admin/eventos/:id/garantia',
    authController.isauthenticated,
    eventosController.configurarGarantia
);

router.post(
    '/caja/eventos/:id/confirmar',
    authController.isauthenticated,
    eventosController.confirmarReservacion
);

// ==========================================
// SPRINT 4 - CONTROL DE EVENTOS
// ==========================================

router.get(
    '/eventos/:id/control',
    authController.isauthenticated,
    controlEventosController.getControlEvento
);

router.post(
    '/eventos/:id/iniciar',
    authController.isauthenticated,
    rentasBrincolinesController.validarAsignacionSalon,
    controlEventosController.iniciarEvento
);

router.post(
    '/admin/eventos/:id/inspeccion',
    authController.isauthenticated,
    controlEventosController.guardarInspeccion
);

router.post(
    '/admin/eventos/:id/garantia/resolver',
    authController.isauthenticated,
    controlEventosController.resolverGarantia
);

router.post(
    '/eventos/:id/multa',
    authController.isauthenticated,
    controlEventosController.registrarMulta
);

router.post(
    '/admin/eventos/:id/finalizar',
    authController.isauthenticated,
    controlEventosController.finalizarEvento
);

// ==========================================
// SPRINT 5 - INVENTARIO DE BRINCOLINES
// ==========================================

router.get(
    '/admin/brincolines',
    authController.isauthenticated,
    brincolinesController.getBrincolines
);

router.post(
    '/admin/brincolines/nuevo',
    authController.isauthenticated,
    brincolinesController.crearBrincolin
);

router.post(
    '/admin/brincolines/:id/editar',
    authController.isauthenticated,
    brincolinesController.editarBrincolin
);

router.post(
    '/admin/brincolines/:id/estado',
    authController.isauthenticated,
    brincolinesController.cambiarEstadoBrincolin
);

// ==========================================
// SPRINT 5 - RENTAS A DOMICILIO
// ==========================================

router.get(
    '/caja/brincolines',
    authController.isauthenticated,
    rentasBrincolinesController.getRentas
);

router.get(
    '/caja/brincolines/disponibilidad',
    authController.isauthenticated,
    rentasBrincolinesController.getDisponibilidad
);

router.post(
    '/caja/brincolines/rentas',
    authController.isauthenticated,
    rentasBrincolinesController.crearRenta
);

router.post(
    '/caja/brincolines/rentas/:id/entregar',
    authController.isauthenticated,
    pagosBrincolinesController.validarPagoAntesDeEntrega,
    rentasBrincolinesController.entregarRenta
);

router.post(
    '/caja/brincolines/rentas/:id/devolver',
    authController.isauthenticated,
    pagosBrincolinesController.devolverRenta
);

router.post(
    '/admin/brincolines/rentas/:id/cancelar',
    authController.isauthenticated,
    pagosBrincolinesController.cancelarRenta
);

// ==========================================
// SPRINT 5 - PAGOS Y GARANTÍAS
// ==========================================

router.get(
    '/caja/brincolines/rentas/:id/pagos',
    authController.isauthenticated,
    pagosBrincolinesController.getPagos
);

router.post(
    '/caja/brincolines/rentas/:id/pagos',
    authController.isauthenticated,
    pagosBrincolinesController.registrarPago
);

router.post(
    '/admin/brincolines/rentas/:id/garantia',
    authController.isauthenticated,
    pagosBrincolinesController.resolverGarantia
);

router.post(
    '/admin/brincolines/rentas/:id/devolucion',
    authController.isauthenticated,
    pagosBrincolinesController.registrarDevolucion
);

// ==========================================
// SPRINT 5 - ASIGNACIÓN A SALONES
// ==========================================

router.get(
    '/admin/brincolines/asignaciones',
    authController.isauthenticated,
    rentasBrincolinesController.getAsignaciones
);

router.post(
    '/admin/brincolines/asignaciones/:id',
    authController.isauthenticated,
    rentasBrincolinesController.asignarSalon
);

router.post(
    '/admin/brincolines/asignaciones/:id/liberar',
    authController.isauthenticated,
    rentasBrincolinesController.liberarSalon
);

// ==========================================
// SPRINT 5 - SUSTITUCIONES E INCIDENCIAS
// ==========================================

router.get(
    '/caja/brincolines/rentas/:id/incidencias',
    authController.isauthenticated,
    incidenciasBrincolinesController.getIncidencias
);

router.post(
    '/admin/brincolines/rentas/:id/sustituir',
    authController.isauthenticated,
    incidenciasBrincolinesController.sustituir
);

router.post(
    '/admin/brincolines/rentas/:id/reembolso/autorizar',
    authController.isauthenticated,
    incidenciasBrincolinesController.autorizarReembolso
);

router.post(
    '/admin/brincolines/rentas/:id/reembolso/registrar',
    authController.isauthenticated,
    incidenciasBrincolinesController.registrarReembolso
);

// ==========================================
// SPRINT 6 - TURNOS Y CORTES DE CAJA
// ==========================================

// Cajero y administrador: turno personal
router.get(
    '/caja/turno',
    authController.isauthenticated,
    cajaController.getMiCaja
);

// Abrir turno
router.post(
    '/caja/turno/abrir',
    authController.isauthenticated,
    cajaController.abrirTurno
);

// Cerrar turno a ciegas
router.post(
    '/caja/turno/cerrar',
    authController.isauthenticated,
    cajaController.cerrarTurno
);

// Administración: listado de cortes
router.get(
    '/admin/caja/cortes',
    authController.isauthenticated,
    cajaController.getCortes
);

// Administración: detalle de un corte
router.get(
    '/admin/caja/cortes/:id',
    authController.isauthenticated,
    cajaController.getCortes
);

// Administración: finalizar revisión
router.post(
    '/admin/caja/cortes/:id/revisar',
    authController.isauthenticated,
    cajaController.revisarCorte
);

module.exports = router;