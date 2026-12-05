
// ==========================================
// SNACKS & MORE - SISTEMA DE COMANDAS
// COCINA Y SUPERVISIÓN DE ADMINISTRADOR
// ==========================================

const $ = id => document.getElementById(id);

const rolUsuario = document.body.dataset.rol;
const esAdministrador = rolUsuario === 'admin';
const esCocinero = rolUsuario === 'cocina';

let cargando = false;
let guardando = false;

// Solo acciones permitidas para cocina
const acciones = {
    pendiente: {
        estado: 'preparando',
        texto: '🔥 Iniciar preparación'
    },

    preparando: {
        estado: 'listo',
        texto: '✅ Marcar como listo'
    }
};

// Evitar HTML introducido desde MySQL
function escapar(valor) {
    return String(valor ?? '').replace(
        /[&<>"']/g,
        caracter => ({
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#39;'
        })[caracter]
    );
}

// ==========================================
// 1. MOSTRAR INGREDIENTES
// ==========================================

function mostrarIngredientes(ingredientes) {
    const incluidos = ingredientes.filter(
        ing => ing.accion === 'incluido'
    );

    const retirados = ingredientes.filter(
        ing => ing.accion === 'retirado'
    );

    const extras = ingredientes.filter(
        ing => ing.accion === 'extra'
    );

    let html = '<div class="modificaciones">';

    // Ingredientes retirados
    retirados.forEach(ing => {
        html += `
            <div class="ingrediente retirado">
                🚫 SIN ${escapar(ing.nombre)}
                ${Number(ing.cantidad) > 1
                    ? `(×${Number(ing.cantidad)})`
                    : ''}
            </div>
        `;
    });

    // Extras y aderezos
    extras.forEach(ing => {
        const esAderezo = String(ing.nombre)
            .startsWith('Aderezo: ');

        html += `
            <div class="ingrediente extra">
                ${esAderezo ? '🥫' : '➕'}
                ${Number(ing.cantidad)}
                ${esAderezo ? '' : 'extra de'}
                ${escapar(ing.nombre)}
            </div>
        `;
    });

    html += '</div>';

    // Ingredientes incluidos y sabores
    if (incluidos.length > 0) {
        html += `
            <details class="ingredientes-incluidos">
                <summary>
                    Ver ingredientes incluidos
                    (${incluidos.length})
                </summary>

                <ul>
                    ${incluidos.map(ing => `
                        <li>
                            ${Number(ing.cantidad)}×
                            ${escapar(ing.nombre)}
                        </li>
                    `).join('')}
                </ul>
            </details>
        `;
    }

    return html;
}

// ==========================================
// 2. CREAR TARJETA DE COMANDA
// ==========================================

function crearTarjeta(comanda, mostrarCancelarOrden = false) {
    const estado = comanda.estado_preparacion;
    const accion = esCocinero ? acciones[estado] : null;

    const id = Number(comanda.detalle_id);
    const folio = Number(comanda.orden_id);
    const cantidad = Number(comanda.cantidad);

    const ubicacion = comanda.tipo_servicio === 'para_llevar'
        ? '🛍️ Para llevar'
        : `🍽️ Mesa ${escapar(comanda.numero_mesa ?? '—')}`;

    // Solo cocina puede iniciar o finalizar preparación
    const botonEstado = accion
        ? `
            <button type="button"
                    class="boton-estado"
                    data-id="${id}"
                    data-accion="${accion.estado}">
                ${accion.texto}
            </button>
        `
        : '';

    // Solo admin y únicamente cuando toda la orden
    // sigue pendiente.
    const botonCancelar =
        esAdministrador &&
        mostrarCancelarOrden &&
        Number(comanda.puede_cancelar_orden) === 1
            ? `
                <button type="button"
                        class="boton-cancelar"
                        data-orden="${folio}"
                        data-accion="cancelar-orden">
                    Cancelar orden #${folio}
                </button>
            `
            : '';

    const mensajeListo = estado === 'listo'
        ? `
            <span class="ingrediente extra">
                📦 Esperando entrega del repartidor
            </span>
        `
        : '';

    const mensajeAdmin =
        esAdministrador && estado !== 'listo'
            ? `
                <span class="ingrediente">
                    👁️ Solo supervisión
                </span>
            `
            : '';

    return `
        <article class="comanda ${escapar(estado)}">

            <div class="comanda-superior">
                <span class="folio">
                    Orden #${folio}
                </span>

                <span class="hora">
                    ${escapar(comanda.fecha_orden)}
                </span>
            </div>

            <div class="comanda-cliente">
                👤 ${escapar(comanda.cliente_nombre)}
            </div>

            <div class="comanda-ubicacion">
                <span>${ubicacion}</span>
                <span>Producto #${id}</span>
            </div>

            <h4 class="comanda-producto">
                ${cantidad}×
                ${escapar(comanda.producto_nombre)}
            </h4>

            ${mostrarIngredientes(comanda.ingredientes || [])}

            <div class="acciones-comanda">
                ${botonEstado}
                ${botonCancelar}
                ${mensajeListo}
                ${mensajeAdmin}
            </div>

        </article>
    `;
}

// ==========================================
// 3. COLOCAR COMANDAS EN COLUMNAS
// ==========================================

function pintarComandas(comandas) {
    const grupos = {
        pendiente: [],
        preparando: [],
        listo: []
    };

    comandas.forEach(comanda => {
        const estado = comanda.estado_preparacion;

        if (grupos[estado]) {
            grupos[estado].push(comanda);
        }
    });

    const columnas = [
        {
            estado: 'pendiente',
            contenedor: 'columnaPendientes',
            cantidad: 'cantidadPendientes',
            resumen: 'resumenPendientes'
        },

        {
            estado: 'preparando',
            contenedor: 'columnaPreparando',
            cantidad: 'cantidadPreparando',
            resumen: 'resumenPreparando'
        },

        {
            estado: 'listo',
            contenedor: 'columnaListos',
            cantidad: 'cantidadListos',
            resumen: 'resumenListos'
        }
    ];

    // Una sola opción "Cancelar orden" por orden.
    const ordenesConBoton = new Set();

    columnas.forEach(columna => {
        const elementos = grupos[columna.estado];

        $(columna.cantidad).textContent =
            elementos.length;

        $(columna.resumen).textContent =
            elementos.length;

        if (elementos.length === 0) {
            $(columna.contenedor).innerHTML = `
                <p class="sin-comandas">
                    No hay productos en esta etapa.
                </p>
            `;

        } else {
            $(columna.contenedor).innerHTML =
                elementos.map(comanda => {
                    const folio = Number(comanda.orden_id);

                    const mostrarCancelar =
                        esAdministrador &&
                        columna.estado === 'pendiente' &&
                        Number(comanda.puede_cancelar_orden) === 1 &&
                        !ordenesConBoton.has(folio);

                    if (mostrarCancelar) {
                        ordenesConBoton.add(folio);
                    }

                    return crearTarjeta(
                        comanda,
                        mostrarCancelar
                    );
                }).join('');
        }
    });
}

// ==========================================
// 4. CONSULTAR COMANDAS EN MYSQL
// ==========================================

async function cargarComandas() {
    if (cargando || guardando || document.hidden) {
        return;
    }

    cargando = true;

    try {
        const respuesta = await fetch(
            '/cocina/comandas',
            {
                method: 'GET',
                headers: {
                    'Accept': 'application/json'
                },
                cache: 'no-store'
            }
        );

        const tipo =
            respuesta.headers.get('content-type') || '';

        if (!tipo.includes('application/json')) {
            throw new Error(
                'La sesión pudo haber expirado. ' +
                'Inicia sesión nuevamente.'
            );
        }

        const resultado = await respuesta.json();

        if (!respuesta.ok || !resultado.ok) {
            throw new Error(
                resultado.error ||
                'No se pudieron consultar las comandas.'
            );
        }

        pintarComandas(resultado.comandas);

        const hora = new Date().toLocaleTimeString(
            'es-MX',
            {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit'
            }
        );

        $('estadoConexion').textContent =
            '🟢 Conectado · Actualizado a las ' + hora;

    } catch (error) {
        console.error(
            'Error consultando comandas:',
            error
        );

        $('estadoConexion').textContent =
            '🔴 Sin actualización: ' + error.message;

    } finally {
        cargando = false;
    }
}

// ==========================================
// 5. MOSTRAR MENSAJES
// ==========================================

function mostrarMensaje(texto) {
    $('mensajeCocina').textContent = texto;
    $('mensajeCocina').hidden = false;
}

function limpiarMensaje() {
    $('mensajeCocina').textContent = '';
    $('mensajeCocina').hidden = true;
}

// ==========================================
// 6. ACCIONES DE COCINA Y ADMIN
// ==========================================

document.querySelector('.tablero').addEventListener(
    'click',
    async event => {
        const boton = event.target.closest(
            'button[data-accion]'
        );

        if (!boton || guardando) return;

        const accion = boton.dataset.accion;
        const esCancelacion = accion === 'cancelar-orden';

        // ADMIN: únicamente cancelar orden pendiente
        if (esCancelacion && !esAdministrador) {
            return;
        }

        // COCINA: únicamente preparar o marcar listo
        if (!esCancelacion && !esCocinero) {
            return;
        }

        if (
            !esCancelacion &&
            !['preparando', 'listo'].includes(accion)
        ) {
            return;
        }

        const id = Number(
            esCancelacion
                ? boton.dataset.orden
                : boton.dataset.id
        );

        if (!Number.isSafeInteger(id) || id <= 0) {
            return;
        }

        if (esCancelacion) {
            const confirmar = window.confirm(
                `¿Cancelar completamente la orden #${id}?\n\n` +
                'Solo se permite si todos los platillos ' +
                'siguen pendientes.\n\n' +
                'Esto NO realiza un reembolso al cliente.'
            );

            if (!confirmar) return;
        }

        guardando = true;
        limpiarMensaje();

        boton.disabled = true;
        const textoAnterior = boton.textContent;

        boton.textContent = 'Guardando...';

        let guardadoCorrectamente = false;

        try {
            const url = esCancelacion
                ? `/admin/ordenes/${id}/cancelar`
                : `/cocina/detalles/${id}/estado`;

            const respuesta = await fetch(url, {
                method: 'POST',

                headers: {
                    'Content-Type': 'application/json',
                    'Accept': 'application/json'
                },

                body: JSON.stringify(
                    esCancelacion
                        ? {}
                        : { estado: accion }
                )
            });

            const tipo =
                respuesta.headers.get('content-type') || '';

            if (!tipo.includes('application/json')) {
                throw new Error(
                    'La sesión pudo haber expirado.'
                );
            }

            const resultado = await respuesta.json();

            if (!respuesta.ok || !resultado.ok) {
                throw new Error(
                    resultado.error ||
                    'No se pudo realizar la acción.'
                );
            }

            guardadoCorrectamente = true;

        } catch (error) {
            console.error(
                'Error al actualizar:',
                error
            );

            mostrarMensaje(error.message);

        } finally {
            guardando = false;
            boton.disabled = false;
            boton.textContent = textoAnterior;
        }

        if (guardadoCorrectamente) {
            await cargarComandas();
        }
    }
);

// ==========================================
// 7. ACTUALIZACIÓN AUTOMÁTICA
// ==========================================

$('actualizarComandas').addEventListener(
    'click',
    cargarComandas
);

setInterval(() => {
    cargarComandas();
}, 5000);

document.addEventListener(
    'visibilitychange',
    () => {
        if (!document.hidden) {
            cargarComandas();
        }
    }
);

cargarComandas();
