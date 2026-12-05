
// ==========================================
// SNACKS & MORE - MÓDULO DE REPARTIDOR
// ==========================================

const $ = id => document.getElementById(id);

let cargando = false;
let guardando = false;

// ==========================================
// 1. FUNCIONES AUXILIARES
// ==========================================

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

function mostrarMensaje(texto) {
    $('mensajeEntrega').textContent = texto;
    $('mensajeEntrega').hidden = false;
}

function limpiarMensaje() {
    $('mensajeEntrega').textContent = '';
    $('mensajeEntrega').hidden = true;
}

// ==========================================
// 2. CREAR TARJETA DE ENTREGA
// ==========================================

function crearTarjeta(orden) {
    const id = Number(orden.orden_id);

    const ubicacion =
        orden.tipo_servicio === 'para_llevar'
            ? '🛍️ Pedido para llevar'
            : `🍽️ Mesa ${escapar(orden.numero_mesa ?? '—')}`;

    const productos = (orden.productos || []).map(
        producto => `
            <li>
                <strong>${Number(producto.cantidad)}×</strong>
                ${escapar(producto.producto_nombre)}
            </li>
        `
    ).join('');

    return `
        <article class="tarjeta-entrega">

            <div class="entrega-superior">
                <span class="entrega-folio">
                    Orden #${id}
                </span>

                <span class="entrega-hora">
                    ${escapar(orden.fecha_orden)}
                </span>
            </div>

            <div class="entrega-cliente">
                👤 ${escapar(orden.cliente_nombre)}
            </div>

            <div class="entrega-ubicacion">
                ${ubicacion}
            </div>

            <div class="entrega-productos">
                <h4>Productos a entregar</h4>

                <ul>
                    ${productos}
                </ul>
            </div>

            <button type="button"
                    class="btn-entregar"
                    data-orden="${id}">
                ✅ Marcar como entregada
            </button>

        </article>
    `;
}

// ==========================================
// 3. MOSTRAR ÓRDENES LISTAS
// ==========================================

function pintarEntregas(entregas) {
    $('cantidadEntregas').textContent =
        entregas.length;

    if (!entregas.length) {
        $('listaEntregas').innerHTML = `
            <div class="sin-entregas">
                <div style="font-size:2.5rem">✅</div>

                <h3>No hay órdenes pendientes de entrega</h3>

                <p>
                    Cuando cocina termine una orden completa,
                    aparecerá automáticamente aquí.
                </p>
            </div>
        `;

        return;
    }

    $('listaEntregas').innerHTML =
        entregas.map(crearTarjeta).join('');
}

// ==========================================
// 4. CONSULTAR MYSQL
// ==========================================

async function cargarEntregas() {
    if (
        cargando ||
        guardando ||
        document.hidden
    ) {
        return;
    }

    cargando = true;

    try {
        const respuesta = await fetch(
            '/repartidor/ordenes',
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
                'No se pudieron consultar las entregas.'
            );
        }

        pintarEntregas(resultado.entregas);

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
            'Error al consultar repartidor:',
            error
        );

        $('estadoConexion').textContent =
            '🔴 Sin actualización: ' + error.message;

        mostrarMensaje(error.message);

    } finally {
        cargando = false;
    }
}

// ==========================================
// 5. MARCAR ORDEN COMO ENTREGADA
// ==========================================

$('listaEntregas').addEventListener(
    'click',
    async event => {
        const boton = event.target.closest(
            'button[data-orden]'
        );

        if (!boton || guardando) return;

        const ordenId = Number(
            boton.dataset.orden
        );

        if (
            !Number.isSafeInteger(ordenId) ||
            ordenId <= 0
        ) {
            return;
        }

        const confirmar = window.confirm(
            `¿Confirmar la entrega de la orden #${ordenId}?\n\n` +
            'Todos los productos de esta orden ' +
            'quedarán marcados como ENTREGADOS.'
        );

        if (!confirmar) return;

        guardando = true;
        limpiarMensaje();

        boton.disabled = true;

        const textoAnterior = boton.textContent;
        boton.textContent = 'Guardando entrega...';

        let completada = false;

        try {
            const respuesta = await fetch(
                `/repartidor/ordenes/${ordenId}/entregar`,
                {
                    method: 'POST',

                    headers: {
                        'Content-Type': 'application/json',
                        'Accept': 'application/json'
                    },

                    body: JSON.stringify({})
                }
            );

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
                    'No se pudo confirmar la entrega.'
                );
            }

            completada = true;

        } catch (error) {
            console.error(
                'Error al entregar pedido:',
                error
            );

            mostrarMensaje(error.message);

        } finally {
            guardando = false;
            boton.disabled = false;
            boton.textContent = textoAnterior;
        }

        if (completada) {
            await cargarEntregas();
        }
    }
);

// ==========================================
// 6. ACTUALIZACIÓN AUTOMÁTICA
// ==========================================

$('actualizarEntregas').addEventListener(
    'click',
    cargarEntregas
);

setInterval(() => {
    cargarEntregas();
}, 5000);

document.addEventListener(
    'visibilitychange',
    () => {
        if (!document.hidden) {
            cargarEntregas();
        }
    }
);

// Primera consulta
cargarEntregas();
