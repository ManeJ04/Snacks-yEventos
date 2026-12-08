const $ = id => document.getElementById(id);

let cargando = false;
let guardando = false;

function escapar(valor) {
    return String(valor ?? '').replace(/[&<>"']/g, c => ({
        '&':'&amp;',
        '<':'&lt;',
        '>':'&gt;',
        '"':'&quot;',
        "'":'&#39;'
    })[c]);
}

// MOSTRAR PRODUCTOS Y PERSONALIZACIONES

function mostrarProductos(productos) {
    return productos.map(p => {
        const ingredientes = p.ingredientes || [];

        const retirados = ingredientes.filter(i =>
            i.accion === 'retirado'
        );

        const extras = ingredientes.filter(i =>
            i.accion === 'extra'
        );

        const incluidos = ingredientes.filter(i =>
            i.accion === 'incluido'
        );

        return `
            <li>
                <strong>
                    ${Number(p.cantidad)} × ${escapar(p.producto_nombre)}
                </strong>

                ${retirados.map(i => `
                    <div style="color:#a84d4d;font-size:11px">
                        🚫 Sin ${escapar(i.nombre)}
                    </div>
                `).join('')}

                ${extras.map(i => `
                    <div style="color:#946c33;font-size:11px">
                        ➕ ${Number(i.cantidad)} × ${escapar(i.nombre)}
                    </div>
                `).join('')}

                ${incluidos.length ? `
                    <details style="font-size:11px">
                        <summary>Ver ingredientes</summary>
                        ${incluidos.map(i => `
                            <div>
                                ${Number(i.cantidad)} × ${escapar(i.nombre)}
                            </div>
                        `).join('')}
                    </details>
                ` : ''}
            </li>
        `;
    }).join('');
}

// CREAR TARJETA DE ENTREGA

function crearTarjeta(orden) {
    const evento = orden.origen === 'evento';
    const origen = evento ? 'evento' : 'venta';
    const id = Number(orden.orden_id);

    const ubicacion = evento
        ? `🎉 Salón: ${escapar(orden.salon_nombre)}`
        : orden.tipo_servicio === 'para_llevar'
            ? '🛍️ Para llevar'
            : `🍽️ Mesa ${escapar(orden.numero_mesa ?? '—')}`;

    return `
        <article class="tarjeta-entrega"
            ${evento ? 'style="border-top:4px solid #927344"' : ''}>

            <div class="entrega-superior">
                <span class="entrega-folio">
                    ${evento ? 'Evento' : 'Orden'} #${id}
                </span>
                <span class="entrega-hora">
                    ${escapar(orden.fecha_orden)}
                </span>
            </div>

            ${evento ? `
                <div style="padding:9px;background:#f7f0e5;
                    color:#80602f;border-radius:7px;margin-bottom:12px;
                    font-size:12px;font-weight:700">
                    🎉 ENTREGA DE EVENTO
                </div>
            ` : ''}

            <div class="entrega-cliente">
                👤 ${escapar(orden.cliente_nombre)}
            </div>

            <div class="entrega-ubicacion">
                ${ubicacion}
            </div>

            ${evento ? `
                ${orden.salon_imagen ? `
                    <img src="${escapar(orden.salon_imagen)}"
                        alt="${escapar(orden.salon_nombre)}"
                        style="width:100%;height:145px;
                            object-fit:cover;border-radius:9px;
                            margin-bottom:12px"
                        onerror="this.hidden=true">
                ` : ''}

                <div style="font-size:12px;color:#64748b;margin-bottom:15px">
                    Entrega programada:<br>
                    <strong>
                        ${escapar(orden.entrega_programada || 'Sin horario')}
                    </strong>
                    <p style="color:#398261;margin:8px 0">
                        ✓ Alimentos listos. Puedes entregarlos ahora.
                    </p>
                </div>
            ` : ''}

            <div class="entrega-productos">
                <h4>Productos por entregar</h4>
                <ul>
                    ${mostrarProductos(orden.productos || [])}
                </ul>
            </div>

            <button type="button" class="btn-entregar"
                data-orden="${id}" data-origen="${origen}">
                ✅ ${evento ? 'Entregar alimentos al salón' : 'Confirmar entrega'}
            </button>

        </article>
    `;
}

// MOSTRAR ENTREGAS

function pintarEntregas(ordenes) {
    $('cantidadEntregas').textContent = ordenes.length;

    if (!ordenes.length) {
        $('listaEntregas').innerHTML = `
            <div class="sin-entregas">
                <h3>No hay pedidos listos</h3>
                Los pedidos aparecerán cuando cocina termine su preparación.
            </div>
        `;
        return;
    }

    const normales = ordenes.filter(o => o.origen !== 'evento');
    const eventos = ordenes.filter(o => o.origen === 'evento');

    $('listaEntregas').innerHTML = `
        ${normales.length ? `
            <h3 style="grid-column:1/-1;font-size:15px;margin:5px 0">
                🍽️ Pedidos del restaurante
            </h3>
            ${normales.map(crearTarjeta).join('')}
        ` : ''}

        ${eventos.length ? `
            <h3 style="grid-column:1/-1;font-size:15px;margin:5px 0">
                🎉 Alimentos para eventos
            </h3>
            ${eventos.map(crearTarjeta).join('')}
        ` : ''}
    `;
}

function mostrarMensaje(texto) {
    $('mensajeEntrega').textContent = texto;
    $('mensajeEntrega').hidden = !texto;
}

// CONSULTAR ENTREGAS

async function cargarEntregas() {
    if (cargando || guardando || document.hidden) return;

    cargando = true;

    try {
        const respuesta = await fetch('/repartidor/ordenes', {
            headers:{'Accept':'application/json'},
            cache:'no-store'
        });

        if (!(respuesta.headers.get('content-type') || '').includes('application/json')) {
            throw new Error('La sesión pudo haber expirado.');
        }

        const datos = await respuesta.json();

        if (!respuesta.ok || !datos.ok) {
            throw new Error(datos.error || 'No se pudieron consultar las entregas.');
        }

        if (guardando) return;

        pintarEntregas([
            ...(datos.entregas || []),
            ...(datos.entregasEvento || [])
        ]);

        $('estadoConexion').textContent =
            '🟢 Conectado · Actualizado a las ' +
            new Date().toLocaleTimeString('es-MX');

    } catch (error) {
        $('estadoConexion').textContent =
            '🔴 Sin actualización: ' + error.message;
    } finally {
        cargando = false;
    }
}

// CONFIRMAR ENTREGA

$('listaEntregas').addEventListener('click', async e => {
    const boton = e.target.closest('button[data-orden]');

    if (!boton || guardando || cargando) return;

    const id = Number(boton.dataset.orden);
    const origen = boton.dataset.origen || 'venta';
    const evento = origen === 'evento';

    if (!Number.isSafeInteger(id) || id <= 0) return;
    if (!['venta','evento'].includes(origen)) return;

    const confirmar = confirm(
        evento
            ? `¿Confirmas que entregaste los alimentos del evento #${id} en el salón correspondiente?`
            : `¿Confirmas la entrega de la orden #${id}?`
    );

    if (!confirmar) return;

    guardando = true;
    mostrarMensaje('');

    const texto = boton.textContent;
    boton.disabled = true;
    boton.textContent = 'Registrando entrega...';

    try {
        const respuesta = await fetch(`/repartidor/ordenes/${id}/entregar`, {
            method:'POST',
            headers:{
                'Content-Type':'application/json',
                'Accept':'application/json'
            },
            body:JSON.stringify({origen})
        });

        const datos = await respuesta.json();

        if (!respuesta.ok || !datos.ok) {
            throw new Error(datos.error || 'No se pudo registrar la entrega.');
        }

        mostrarMensaje(
            evento
                ? `✅ Alimentos del evento #${id} entregados correctamente.`
                : `✅ Orden #${id} entregada correctamente.`
        );

    } catch (error) {
        mostrarMensaje(error.message);
    } finally {
        guardando = false;
        boton.disabled = false;
        boton.textContent = texto;
        cargarEntregas();
    }
});

// ACTUALIZACIÓN AUTOMÁTICA

$('actualizarEntregas').addEventListener('click', cargarEntregas);

document.addEventListener('visibilitychange', () => {
    if (!document.hidden) cargarEntregas();
});

setInterval(cargarEntregas, 5000);
cargarEntregas();