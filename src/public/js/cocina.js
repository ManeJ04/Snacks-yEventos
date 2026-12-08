const $ = id => document.getElementById(id);

const rol = document.body.dataset.rol;
const esAdministrador = rol === 'admin';
const esCocinero = rol === 'cocina';

let cargando = false;
let guardando = false;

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

function escapar(valor) {
    return String(valor ?? '').replace(/[&<>"']/g, c => ({
        '&':'&amp;',
        '<':'&lt;',
        '>':'&gt;',
        '"':'&quot;',
        "'":'&#39;'
    })[c]);
}

// MOSTRAR INGREDIENTES

function mostrarIngredientes(ingredientes) {
    const incluidos = ingredientes.filter(i => i.accion === 'incluido');
    const retirados = ingredientes.filter(i => i.accion === 'retirado');
    const extras = ingredientes.filter(i => i.accion === 'extra');

    return `
        <div class="modificaciones">
            ${retirados.map(i => `
                <div class="ingrediente retirado">
                    🚫 SIN ${escapar(i.nombre)}
                    ${Number(i.cantidad) > 1 ? `(×${Number(i.cantidad)})` : ''}
                </div>
            `).join('')}

            ${extras.map(i => `
                <div class="ingrediente extra">
                    ➕ ${Number(i.cantidad)} × ${escapar(i.nombre)}
                </div>
            `).join('')}
        </div>

        ${incluidos.length ? `
            <details class="ingredientes-incluidos">
                <summary>
                    Ver ingredientes incluidos (${incluidos.length})
                </summary>
                <ul>
                    ${incluidos.map(i => `
                        <li>${Number(i.cantidad)} × ${escapar(i.nombre)}</li>
                    `).join('')}
                </ul>
            </details>
        ` : ''}
    `;
}

// CREAR TARJETA

function crearTarjeta(c, mostrarCancelar = false) {
    const evento = c.origen === 'evento';
    const origen = evento ? 'evento' : 'venta';
    const estado = c.estado_preparacion;
    const accion = esCocinero ? acciones[estado] : null;
    const id = Number(c.detalle_id);
    const folio = Number(c.orden_id);

    const ubicacion = evento
        ? `🎉 Salón: ${escapar(c.salon_nombre)}`
        : c.tipo_servicio === 'para_llevar'
            ? '🛍️ Para llevar'
            : `🍽️ Mesa ${escapar(c.numero_mesa ?? '—')}`;

    return `
        <article class="comanda ${escapar(estado)}"
            ${evento ? 'style="border-left:4px solid #927344"' : ''}>

            <div class="comanda-superior">
                <span class="folio">
                    ${evento ? 'Evento' : 'Orden'} #${folio}
                </span>
                <span class="hora">${escapar(c.fecha_orden)}</span>
            </div>

            ${evento ? `
                <div style="padding:7px 10px;background:#f7f0e5;
                    color:#80602f;border-radius:7px;margin-bottom:10px;
                    font-size:12px;font-weight:700">
                    🎉 ALIMENTOS DE EVENTO
                </div>
            ` : ''}

            <div class="comanda-cliente">
                👤 ${escapar(c.cliente_nombre)}
            </div>

            <div class="comanda-ubicacion">
                <span>${ubicacion}</span>
                <span>Producto #${id}</span>
            </div>

            ${evento ? `
                <div style="font-size:12px;margin:10px 0;color:#64748b">
                    Entrega programada:<br>
                    <strong>
                        ${escapar(c.entrega_programada || 'Sin horario')}
                    </strong>
                </div>

                ${c.salon_imagen ? `
                    <img src="${escapar(c.salon_imagen)}"
                        alt="${escapar(c.salon_nombre)}"
                        style="width:100%;height:110px;object-fit:cover;
                            border-radius:8px;margin-bottom:10px"
                        onerror="this.hidden=true">
                ` : ''}
            ` : ''}

            <h4 class="comanda-producto">
                ${Number(c.cantidad)} × ${escapar(c.producto_nombre)}
            </h4>

            ${mostrarIngredientes(c.ingredientes || [])}

            ${evento && c.observaciones ? `
                <div class="ingrediente extra">
                    Observaciones: ${escapar(c.observaciones)}
                </div>
            ` : ''}

            <div class="acciones-comanda">
                ${accion ? `
                    <button type="button" class="boton-estado"
                        data-id="${id}"
                        data-origen="${origen}"
                        data-accion="${accion.estado}">
                        ${accion.texto}
                    </button>
                ` : ''}

                ${!evento && esAdministrador && mostrarCancelar ? `
                    <button type="button" class="boton-cancelar"
                        data-orden="${folio}"
                        data-origen="venta"
                        data-accion="cancelar-orden">
                        Cancelar orden #${folio}
                    </button>
                ` : ''}

                ${estado === 'listo' ? `
                    <span class="ingrediente extra">
                        📦 Esperando entrega del repartidor
                    </span>
                ` : ''}

                ${esAdministrador && estado !== 'listo' ? `
                    <span class="ingrediente">👁️ Solo supervisión</span>
                ` : ''}
            </div>
        </article>
    `;
}

// PINTAR COLUMNAS

function pintarComandas(comandas) {
    const columnas = [
        ['pendiente','columnaPendientes','cantidadPendientes','resumenPendientes'],
        ['preparando','columnaPreparando','cantidadPreparando','resumenPreparando'],
        ['listo','columnaListos','cantidadListos','resumenListos']
    ];

    const ordenesConBoton = new Set();

    columnas.forEach(([estado, contenedor, cantidad, resumen]) => {
        const elementos = comandas.filter(c =>
            c.estado_preparacion === estado
        );

        $(cantidad).textContent = elementos.length;
        $(resumen).textContent = elementos.length;

        const normales = elementos.filter(c => c.origen !== 'evento');
        const eventos = elementos.filter(c => c.origen === 'evento');

        const tarjetasNormales = normales.map(c => {
            const folio = Number(c.orden_id);

            const cancelar = esAdministrador &&
                estado === 'pendiente' &&
                Number(c.puede_cancelar_orden) === 1 &&
                !ordenesConBoton.has(folio);

            if (cancelar) ordenesConBoton.add(folio);

            return crearTarjeta(c, cancelar);
        }).join('');

        const tarjetasEventos = eventos.map(c =>
            crearTarjeta(c)
        ).join('');

        $(contenedor).innerHTML = elementos.length
            ? `
                ${normales.length ? `
                    <div style="font-size:11px;font-weight:750;
                        color:#64748b;margin:8px 0">
                        RESTAURANTE
                    </div>
                    ${tarjetasNormales}
                ` : ''}

                ${eventos.length ? `
                    <div style="font-size:11px;font-weight:750;
                        color:#80602f;margin:12px 0">
                        EVENTOS Y SALONES
                    </div>
                    ${tarjetasEventos}
                ` : ''}
            `
            : '<p class="sin-comandas">No hay productos en esta etapa.</p>';
    });
}

// CONSULTAR COMANDAS

async function cargarComandas() {
    if (cargando || guardando || document.hidden) return;

    cargando = true;

    try {
        const respuesta = await fetch('/cocina/comandas', {
            headers: {'Accept':'application/json'},
            cache:'no-store'
        });

        if (!(respuesta.headers.get('content-type') || '').includes('application/json')) {
            throw new Error('La sesión pudo haber expirado.');
        }

        const datos = await respuesta.json();

        if (!respuesta.ok || !datos.ok) {
            throw new Error(datos.error || 'No se pudieron consultar las comandas.');
        }

        if (guardando) return;

        pintarComandas([
            ...(datos.comandas || []),
            ...(datos.comandasEvento || [])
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

function mostrarMensaje(texto) {
    $('mensajeCocina').textContent = texto;
    $('mensajeCocina').hidden = !texto;
}

// ACCIONES DE COCINA

document.querySelector('.tablero').addEventListener('click', async e => {
    const boton = e.target.closest('button[data-accion]');

    if (!boton || guardando || cargando) return;

    const accion = boton.dataset.accion;
    const origen = boton.dataset.origen || 'venta';
    const cancelar = accion === 'cancelar-orden';

    if (cancelar && (!esAdministrador || origen !== 'venta')) return;

    if (!cancelar && (!esCocinero ||
        !['preparando','listo'].includes(accion))) return;

    const id = Number(cancelar ? boton.dataset.orden : boton.dataset.id);

    if (!Number.isSafeInteger(id) || id <= 0) return;

    if (cancelar && !confirm(
        `¿Cancelar la orden #${id}?\n\nEsto no realiza un reembolso.`
    )) return;

    guardando = true;
    mostrarMensaje('');

    const texto = boton.textContent;
    boton.disabled = true;
    boton.textContent = 'Guardando...';

    try {
        const url = cancelar
            ? `/admin/ordenes/${id}/cancelar`
            : `/cocina/detalles/${id}/estado`;

        const respuesta = await fetch(url, {
            method:'POST',
            headers:{
                'Content-Type':'application/json',
                'Accept':'application/json'
            },
            body:JSON.stringify(
                cancelar ? {origen} : {estado:accion, origen}
            )
        });

        const datos = await respuesta.json();

        if (!respuesta.ok || !datos.ok) {
            throw new Error(datos.error || 'No se pudo actualizar el pedido.');
        }

    } catch (error) {
        mostrarMensaje(error.message);
    } finally {
        guardando = false;
        boton.disabled = false;
        boton.textContent = texto;
        cargarComandas();
    }
});

// ACTUALIZACIÓN AUTOMÁTICA

$('actualizarComandas').addEventListener('click', cargarComandas);

document.addEventListener('visibilitychange', () => {
    if (!document.hidden) cargarComandas();
});

setInterval(cargarComandas, 5000);
cargarComandas();