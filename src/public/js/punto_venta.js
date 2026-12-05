
const datos = JSON.parse(
    document.getElementById('datosCatalogo').textContent
);

const productos = datos.productos;
const ingredientes = datos.ingredientes;
const $ = id => document.getElementById(id);

let carrito = [];

let productoActual = null;
let cantidadActual = 1;
let indiceEdicion = null;

let ingredientesQuitados = new Set();
let extrasSeleccionados = new Map();
let saboresSeleccionados = new Set();
let aderezosSeleccionados = new Set();

// ==========================================
// FUNCIONES GENERALES
// ==========================================

function centavos(valor) {
    return Math.round(Number(valor || 0) * 100);
}

function dinero(valor) {
    return '$' + (valor / 100).toFixed(2);
}

function escapar(texto) {
    return String(texto ?? '').replace(/[&<>"']/g, c => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    })[c]);
}

function imagen(ruta, emoji, clase) {
    const valida =
        typeof ruta === 'string' &&
        ruta.startsWith('/img/') &&
        !ruta.includes('..');

    return `
        <div class="${clase}">
            <span>${emoji}</span>
            ${valida
                ? `<img src="${escapar(ruta)}" alt="" onerror="this.remove()">`
                : ''}
        </div>
    `;
}

function emojiCategoria(categoria) {
    if (categoria === 'comida') return '🍔';
    if (categoria === 'snack') return '🍟';
    return '🥤';
}

function ingredientesCompatibles(producto) {
    return ingredientes.filter(ing =>
        ing.categoria === producto.categoria &&
        (ing.tipos || []).includes(
            Number(producto.tipo_producto_id)
        )
    );
}

// ==========================================
// 1. CATEGORÍAS Y PRODUCTOS
// ==========================================

document.querySelectorAll('.categoria-card').forEach(boton => {
    boton.addEventListener('click', () => {
        const categoria = boton.dataset.categoria;

        document.querySelectorAll('.categoria-card').forEach(card => {
            card.classList.toggle(
                'seleccionada',
                card === boton
            );
        });

        mostrarProductos(categoria);
    });
});

function mostrarProductos(categoria) {
    const disponibles = productos.filter(
        producto => producto.categoria === categoria
    );

    $('seccionProductos').hidden = false;

    $('tituloCategoria').textContent = {
        comida: '🍔 Comida',
        snack: '🍟 Snacks',
        bebida: '🥤 Bebidas'
    }[categoria] || 'Productos';

    if (!disponibles.length) {
        $('listaProductos').innerHTML =
            '<p>No hay productos disponibles.</p>';
        return;
    }

    $('listaProductos').innerHTML = disponibles.map(producto => `
        <button type="button"
                class="producto-card"
                data-producto="${producto.id}">

            ${imagen(
                producto.imagen,
                emojiCategoria(producto.categoria),
                'imagen-producto'
            )}

            <div class="producto-info">
                <strong>${escapar(producto.nombre)}</strong>
                <span>${dinero(centavos(producto.precio))}</span>
            </div>
        </button>
    `).join('');
}

$('volverCategorias').addEventListener('click', () => {
    $('seccionProductos').hidden = true;

    document.querySelectorAll('.categoria-card').forEach(card => {
        card.classList.remove('seleccionada');
    });
});

$('listaProductos').addEventListener('click', event => {
    const boton = event.target.closest('[data-producto]');

    if (!boton) return;

    const producto = productos.find(
        p => Number(p.id) === Number(boton.dataset.producto)
    );

    if (producto) {
        abrirPersonalizador(producto);
    }
});

// ==========================================
// 2. PERSONALIZAR PRODUCTO
// ==========================================

function abrirPersonalizador(producto, posicion = null) {
    productoActual = producto;
    indiceEdicion = posicion;

    cantidadActual = 1;
    ingredientesQuitados = new Set();
    extrasSeleccionados = new Map();
    saboresSeleccionados = new Set();
    aderezosSeleccionados = new Set();

    if (posicion !== null) {
        const articulo = carrito[posicion];

        cantidadActual = articulo.cantidad;

        ingredientesQuitados = new Set(
            articulo.quitados.map(i => Number(i.id))
        );

        extrasSeleccionados = new Map(
            articulo.extras.map(i =>
                [Number(i.id), Number(i.cantidad)]
            )
        );

        saboresSeleccionados = new Set(
            (articulo.sabores || []).map(i => Number(i.id))
        );

        aderezosSeleccionados = new Set(
            (articulo.aderezos || []).map(i => Number(i.id))
        );
    }

    $('modalTitulo').textContent = producto.nombre;

    $('modalPrecioBase').textContent =
        'Precio base: ' + dinero(centavos(producto.precio));

    $('agregarAlCarrito').textContent =
        posicion === null
            ? 'Agregar al pedido'
            : 'Guardar cambios';

    renderizarIngredientesBase();
    renderizarSabores();
    renderizarExtras();
    renderizarAderezos();
    actualizarPrecioPersonalizado();

    $('modalPersonalizar').showModal();
}

// ==========================================
// 3. INGREDIENTES BASE
// ==========================================

function renderizarIngredientesBase() {
    const receta = productoActual.ingredientesBase || [];

    if (!receta.length) {
        $('ingredientesBase').innerHTML = `
            <p class="ayuda">
                Este producto no tiene ingredientes base configurados.
            </p>
        `;
        return;
    }

    $('ingredientesBase').innerHTML = receta.map(ing => {
        const fijo = ing.tipo === 'fijo';

        const seleccionado =
            !ingredientesQuitados.has(Number(ing.id));

        return `
            <div class="ingrediente-base">
                <label>
                    <input type="checkbox"
                           data-base="${ing.id}"
                           ${seleccionado ? 'checked' : ''}
                           ${fijo ? 'disabled' : ''}>

                    <span>
                        <strong>${escapar(ing.nombre)}</strong>
                        <small>× ${Number(ing.cantidad)} incluido(s)</small>
                    </span>
                </label>

                ${fijo
                    ? '<span class="etiqueta-fijo">🔒 Obligatorio</span>'
                    : '<span class="ayuda">Se puede quitar</span>'
                }
            </div>
        `;
    }).join('');
}

$('ingredientesBase').addEventListener('change', event => {
    const input = event.target.closest('[data-base]');

    if (!input) return;

    const id = Number(input.dataset.base);

    const ingrediente = productoActual.ingredientesBase.find(
        ing => Number(ing.id) === id
    );

    if (!ingrediente || ingrediente.tipo === 'fijo') {
        input.checked = true;
        return;
    }

    if (input.checked) {
        ingredientesQuitados.delete(id);
    } else {
        ingredientesQuitados.add(id);
    }
});

// ==========================================
// 4. SABORES
// ==========================================

function renderizarSabores() {
    const maximo = Number(productoActual.max_sabores || 0);

    $('seccionSabores').hidden = maximo === 0;

    if (maximo === 0) return;

    $('tituloSabores').textContent =
        maximo === 1
            ? 'Elegir sabor'
            : 'Elegir sabores';

    $('ayudaSabores').textContent =
        maximo === 1
            ? 'Selecciona un sabor. No tiene costo adicional.'
            : `Puedes elegir hasta ${maximo} sabores diferentes sin costo adicional.`;

    const disponibles = ingredientesCompatibles(productoActual)
        .filter(ing => Number(ing.es_sabor) === 1);

    if (!disponibles.length) {
        $('listaSabores').innerHTML = `
            <p class="ayuda">
                No hay sabores registrados para este producto.
            </p>
        `;
        return;
    }

    $('listaSabores').innerHTML = disponibles.map(ing => {
        const id = Number(ing.id);
        const seleccionado = saboresSeleccionados.has(id);

        const bloqueado =
            maximo > 1 &&
            saboresSeleccionados.size >= maximo &&
            !seleccionado;

        return `
            <label class="ingrediente-base">
                <span>
                    <input type="${maximo === 1 ? 'radio' : 'checkbox'}"
                           name="saborSeleccionado"
                           value="${id}"
                           ${seleccionado ? 'checked' : ''}
                           ${bloqueado ? 'disabled' : ''}>

                    <strong>${escapar(ing.nombre)}</strong>
                </span>

                <small>Incluido</small>
            </label>
        `;
    }).join('');
}

$('listaSabores').addEventListener('change', event => {
    const input = event.target.closest(
        'input[name="saborSeleccionado"]'
    );

    if (!input) return;

    const id = Number(input.value);
    const maximo = Number(productoActual.max_sabores || 0);

    if (maximo === 1) {
        saboresSeleccionados.clear();
        saboresSeleccionados.add(id);

    } else if (input.checked) {
        if (saboresSeleccionados.size >= maximo) {
            input.checked = false;
            return;
        }

        saboresSeleccionados.add(id);

    } else {
        saboresSeleccionados.delete(id);
    }

    renderizarSabores();
});

// ==========================================
// 5. INGREDIENTES EXTRA
// ==========================================

function renderizarExtras() {
    const disponibles = ingredientesCompatibles(productoActual)
        .filter(ing =>
            Number(ing.permite_extra) === 1 &&
            Number(ing.es_sabor) !== 1 &&
            Number(ing.es_aderezo) !== 1
        );

    if (!disponibles.length) {
        $('ingredientesExtras').innerHTML =
            '<p class="ayuda">No hay ingredientes extra disponibles.</p>';
        return;
    }

    $('ingredientesExtras').innerHTML = disponibles.map(ing => {
        const id = Number(ing.id);
        const cantidad = extrasSeleccionados.get(id) || 0;
        const maximo = Number(ing.max_extra);

        let control;

        if (maximo === 1) {
            control = `
                <button type="button"
                        class="btn-secundario"
                        data-extra="${id}"
                        data-cambio="${cantidad > 0 ? -1 : 1}">
                    ${cantidad > 0
                        ? '✓ Quitar porción extra'
                        : '+ Agregar porción extra'}
                </button>
            `;

        } else {
            control = `
                <div class="control-cantidad">
                    <button type="button"
                            data-extra="${id}"
                            data-cambio="-1"
                            ${cantidad === 0 ? 'disabled' : ''}>
                        −
                    </button>

                    <span>${cantidad}</span>

                    <button type="button"
                            data-extra="${id}"
                            data-cambio="1"
                            ${cantidad >= maximo ? 'disabled' : ''}>
                        +
                    </button>
                </div>
            `;
        }

        return `
            <div class="ingrediente-extra">
                ${imagen(ing.imagen, '🧀', 'imagen-extra')}

                <div class="info-extra">
                    <strong>${escapar(ing.nombre)}</strong>

                    <small>
                        +${dinero(centavos(ing.precio_extra))}
                        por porción extra
                    </small>
                </div>

                ${control}
            </div>
        `;
    }).join('');
}

$('ingredientesExtras').addEventListener('click', event => {
    const boton = event.target.closest('[data-extra]');

    if (!boton) return;

    const id = Number(boton.dataset.extra);
    const cambio = Number(boton.dataset.cambio);

    const ingrediente = ingredientesCompatibles(productoActual)
        .find(i => Number(i.id) === id);

    if (
        !ingrediente ||
        Number(ingrediente.permite_extra) !== 1 ||
        Number(ingrediente.es_sabor) === 1 ||
        Number(ingrediente.es_aderezo) === 1
    ) {
        return;
    }

    const anterior = extrasSeleccionados.get(id) || 0;

    const maximo = Math.min(
        20,
        Number(ingrediente.max_extra)
    );

    const nuevaCantidad = Math.max(
        0,
        Math.min(maximo, anterior + cambio)
    );

    if (nuevaCantidad === 0) {
        extrasSeleccionados.delete(id);
    } else {
        extrasSeleccionados.set(id, nuevaCantidad);
    }

    renderizarExtras();
    actualizarPrecioPersonalizado();
});

// ==========================================
// 6. ADEREZOS
// ==========================================

function renderizarAderezos() {
    const disponibles = ingredientesCompatibles(productoActual)
        .filter(ing => Number(ing.es_aderezo) === 1);

    $('seccionAderezos').hidden = disponibles.length === 0;

    $('listaAderezos').innerHTML = disponibles.map(ing => {
        const id = Number(ing.id);

        return `
            <label class="ingrediente-extra"
                   style="cursor:pointer">

                ${imagen(ing.imagen, '🥫', 'imagen-extra')}

                <div class="info-extra">
                    <strong>${escapar(ing.nombre)}</strong>

                    <small>
                        +${dinero(centavos(ing.precio_extra))}
                        por aderezo
                    </small>
                </div>

                <input type="checkbox"
                       data-aderezo="${id}"
                       ${aderezosSeleccionados.has(id) ? 'checked' : ''}
                       style="width:20px;height:20px;cursor:pointer">
            </label>
        `;
    }).join('');
}

$('listaAderezos').addEventListener('change', event => {
    const input = event.target.closest('[data-aderezo]');

    if (!input) return;

    const id = Number(input.dataset.aderezo);

    if (input.checked) {
        aderezosSeleccionados.add(id);
    } else {
        aderezosSeleccionados.delete(id);
    }

    actualizarPrecioPersonalizado();
});

// ==========================================
// 7. PRECIO PERSONALIZADO
// ==========================================

function precioUnitarioActual() {
    let total = centavos(productoActual.precio);

    extrasSeleccionados.forEach((cantidad, id) => {
        const ing = ingredientes.find(
            i => Number(i.id) === id
        );

        if (ing) {
            total += centavos(ing.precio_extra) * cantidad;
        }
    });

    aderezosSeleccionados.forEach(id => {
        const ing = ingredientes.find(
            i => Number(i.id) === id
        );

        if (ing) {
            total += centavos(ing.precio_extra);
        }
    });

    // Los sabores están incluidos en el precio base.
    return total;
}

function actualizarPrecioPersonalizado() {
    $('cantidadProducto').textContent = cantidadActual;

    const subtotal =
        precioUnitarioActual() * cantidadActual;

    $('subtotalPersonalizado').textContent =
        dinero(subtotal);
}

$('menosProducto').addEventListener('click', () => {
    cantidadActual = Math.max(
        1,
        cantidadActual - 1
    );

    actualizarPrecioPersonalizado();
});

$('masProducto').addEventListener('click', () => {
    cantidadActual = Math.min(
        20,
        cantidadActual + 1
    );

    actualizarPrecioPersonalizado();
});

$('cerrarModal').addEventListener('click', () => {
    $('modalPersonalizar').close();
});

// ==========================================
// 8. AGREGAR AL CARRITO
// ==========================================

$('agregarAlCarrito').addEventListener('click', () => {
    if (!productoActual) return;

    const maxSabores =
        Number(productoActual.max_sabores || 0);

    if (
        maxSabores > 0 &&
        (
            saboresSeleccionados.size < 1 ||
            saboresSeleccionados.size > maxSabores
        )
    ) {
        alert(
            `Selecciona entre 1 y ${maxSabores} sabores.`
        );
        return;
    }

    const quitados = [...ingredientesQuitados].map(id => {
        const ing = productoActual.ingredientesBase.find(
            i => Number(i.id) === id
        );

        return {
            id,
            nombre: ing?.nombre || ''
        };
    });

    const extras = [...extrasSeleccionados.entries()]
        .filter(([, cantidad]) => cantidad > 0)
        .map(([id, cantidad]) => {
            const ing = ingredientes.find(
                i => Number(i.id) === id
            );

            return {
                id,
                nombre: ing.nombre,
                cantidad,
                precio: Number(ing.precio_extra)
            };
        });

    const sabores = [...saboresSeleccionados].map(id => {
        const ing = ingredientes.find(
            i => Number(i.id) === id
        );

        return {
            id,
            nombre: ing.nombre
        };
    });

    const aderezos = [...aderezosSeleccionados].map(id => {
        const ing = ingredientes.find(
            i => Number(i.id) === id
        );

        return {
            id,
            nombre: ing.nombre,
            precio: Number(ing.precio_extra)
        };
    });

    const articulo = {
        producto_id: Number(productoActual.id),
        nombre: productoActual.nombre,
        precio: Number(productoActual.precio),
        cantidad: cantidadActual,
        quitados,
        extras,
        sabores,
        aderezos
    };

    if (indiceEdicion !== null) {
        carrito[indiceEdicion] = articulo;
    } else {
        carrito.push(articulo);
    }

    $('modalPersonalizar').close();
    renderizarCarrito();
});

// ==========================================
// 9. CARRITO Y TOTALES
// ==========================================

function subtotalArticulo(articulo) {
    let unitario = centavos(articulo.precio);

    for (const ing of articulo.extras) {
        unitario += centavos(ing.precio) * ing.cantidad;
    }

    for (const ing of articulo.aderezos || []) {
        unitario += centavos(ing.precio);
    }

    return unitario * articulo.cantidad;
}

function totalCarritoCentavos() {
    return carrito.reduce(
        (total, articulo) =>
            total + subtotalArticulo(articulo),
        0
    );
}

function renderizarCarrito() {
    const contenedor = $('listaCarrito');

    if (!carrito.length) {
        contenedor.innerHTML = `
            <p class="carrito-vacio">
                Todavía no agregas productos.
            </p>
        `;

    } else {
        contenedor.innerHTML = carrito.map((articulo, indice) => {
            const modificaciones = [
                ...(articulo.sabores || []).map(i =>
                    'Sabor: ' + escapar(i.nombre)
                ),

                ...(articulo.aderezos || []).map(i =>
                    'Aderezo: ' + escapar(i.nombre)
                ),

                ...articulo.quitados.map(i =>
                    'Sin ' + escapar(i.nombre)
                ),

                ...articulo.extras.map(i =>
                    '+' + i.cantidad + ' ' + escapar(i.nombre)
                )
            ];

            return `
                <div class="articulo-carrito">
                    <strong>
                        ${articulo.cantidad}×
                        ${escapar(articulo.nombre)}
                    </strong>

                    ${modificaciones.map(texto =>
                        `<small>${texto}</small>`
                    ).join('')}

                    <div class="articulo-acciones">
                        <div>
                            <button type="button"
                                    data-indice="${indice}"
                                    data-accion="menos">−</button>

                            <span>${articulo.cantidad}</span>

                            <button type="button"
                                    data-indice="${indice}"
                                    data-accion="mas">+</button>
                        </div>

                        <strong>
                            ${dinero(subtotalArticulo(articulo))}
                        </strong>
                    </div>

                    <div class="articulo-acciones">
                        <button type="button"
                                data-indice="${indice}"
                                data-accion="editar">
                            Editar
                        </button>

                        <button type="button"
                                class="quitar"
                                data-indice="${indice}"
                                data-accion="eliminar">
                            Eliminar
                        </button>
                    </div>
                </div>
            `;
        }).join('');
    }

    const cantidadTotal = carrito.reduce(
        (suma, articulo) =>
            suma + articulo.cantidad,
        0
    );

    $('totalArticulos').textContent = cantidadTotal;

    $('totalOrden').textContent =
        dinero(totalCarritoCentavos());

    actualizarCambio();
}

$('listaCarrito').addEventListener('click', event => {
    const boton = event.target.closest('[data-accion]');

    if (!boton) return;

    const indice = Number(boton.dataset.indice);
    const accion = boton.dataset.accion;
    const articulo = carrito[indice];

    if (!articulo) return;

    if (accion === 'mas') {
        articulo.cantidad = Math.min(
            20,
            articulo.cantidad + 1
        );
    }

    if (accion === 'menos') {
        articulo.cantidad = Math.max(
            1,
            articulo.cantidad - 1
        );
    }

    if (accion === 'eliminar') {
        carrito.splice(indice, 1);
    }

    if (accion === 'editar') {
        const producto = productos.find(
            p => Number(p.id) === articulo.producto_id
        );

        if (producto) {
            abrirPersonalizador(producto, indice);
        }

        return;
    }

    renderizarCarrito();
});

// ==========================================
// 10. TIPO DE SERVICIO
// ==========================================

$('tipoServicio').addEventListener('change', () => {
    const comerAqui =
        $('tipoServicio').value === 'comer_aqui';

    $('contenedorMesa').hidden = !comerAqui;

    if (!comerAqui) {
        $('mesaId').value = '';
    }
});

// ==========================================
// 11. MÉTODO DE PAGO
// ==========================================

const metodoPago = $('metodoPago');
const efectivoRecibido = $('efectivoRecibido');
const cambioEstimado = $('cambioEstimado');
const contenedorEfectivo = $('contenedorEfectivo');
const botonCobrar = $('revisarOrden');
const mensajePedido = $('mensajePedido');

function actualizarCambio() {
    const total = totalCarritoCentavos();

    const recibido = centavos(
        efectivoRecibido.value
    );

    const cambio = Math.max(
        0,
        recibido - total
    );

    cambioEstimado.textContent = dinero(cambio);
}

metodoPago.addEventListener('change', () => {
    const esEfectivo =
        metodoPago.value === 'efectivo';

    contenedorEfectivo.hidden = !esEfectivo;

    if (!esEfectivo) {
        efectivoRecibido.value = '';
    }

    actualizarCambio();
});

efectivoRecibido.addEventListener(
    'input',
    actualizarCambio
);

// ==========================================
// 12. REVISAR Y COBRAR
// ==========================================

let guardandoVenta = false;

botonCobrar.addEventListener('click', async () => {
    if (guardandoVenta) return;

    const cliente = $('nombreCliente').value.trim();
    const tipoServicio = $('tipoServicio').value;
    const mesa = $('mesaId').value;
    const metodo = metodoPago.value;
    const total = totalCarritoCentavos();

    if (!cliente) {
        alert('Ingresa el nombre del cliente.');
        return;
    }

    if (tipoServicio === 'comer_aqui' && !mesa) {
        alert('Selecciona una mesa.');
        return;
    }

    if (!carrito.length) {
        alert('Agrega al menos un producto.');
        return;
    }

    if (total <= 0) {
        alert('El total debe ser mayor que cero.');
        return;
    }

    if (metodo === 'efectivo') {
        const texto = efectivoRecibido.value.trim();

        if (
            !/^\d{1,8}(\.\d{1,2})?$/.test(texto) ||
            centavos(texto) < total
        ) {
            alert(
                'El efectivo recibido es inválido o insuficiente.'
            );
            return;
        }
    }

    const articulos = carrito.map(articulo => ({
        producto_id: articulo.producto_id,
        cantidad: articulo.cantidad,

        quitados: articulo.quitados.map(i => ({
            id: i.id
        })),

        extras: articulo.extras.map(i => ({
            id: i.id,
            cantidad: i.cantidad
        })),

        sabores: (articulo.sabores || []).map(i => ({
            id: i.id
        })),

        aderezos: (articulo.aderezos || []).map(i => ({
            id: i.id
        }))
    }));

    const detalle = carrito.map(articulo => {
        const modificaciones = [
            ...(articulo.sabores || []).map(i =>
                'Sabor: ' + i.nombre
            ),

            ...(articulo.aderezos || []).map(i =>
                'Aderezo: ' + i.nombre
            ),

            ...articulo.quitados.map(i =>
                'Sin ' + i.nombre
            ),

            ...articulo.extras.map(i =>
                '+' + i.cantidad + ' ' + i.nombre
            )
        ];

        return (
            articulo.cantidad + '× ' + articulo.nombre +
            ' — ' + dinero(subtotalArticulo(articulo)) +
            (
                modificaciones.length
                    ? '\n  ' + modificaciones.join(', ')
                    : ''
            )
        );
    }).join('\n');

    const servicioTexto =
        tipoServicio === 'comer_aqui'
            ? $('mesaId').selectedOptions[0].text
            : 'Para llevar';

    const resumen = [
        'CONFIRMAR COBRO',
        '',
        'Cliente: ' + cliente,
        'Servicio: ' + servicioTexto,
        '',
        detalle,
        '',
        'TOTAL: ' + dinero(total),
        'Método: ' + metodo.toUpperCase()
    ];

    if (metodo === 'efectivo') {
        resumen.push(
            'Recibido: ' + dinero(centavos(efectivoRecibido.value)),
            'Cambio: ' + cambioEstimado.textContent
        );
    }

    resumen.push(
        '',
        'Confirma únicamente si el pago ya fue recibido.',
        '¿Registrar esta orden como PAGADA?'
    );

    if (!window.confirm(resumen.join('\n'))) {
        return;
    }

    guardandoVenta = true;
    botonCobrar.disabled = true;
    botonCobrar.textContent = 'Registrando venta...';

    mensajePedido.textContent =
        'Guardando orden en MySQL...';

    mensajePedido.style.color = '#667085';

    try {
        const respuesta = await fetch('/caja/ordenes', {
            method: 'POST',

            headers: {
                'Content-Type': 'application/json',
                'Accept': 'application/json'
            },

            body: JSON.stringify({
                cliente_nombre: cliente,
                tipo_servicio: tipoServicio,

                mesa_id: tipoServicio === 'comer_aqui'
                    ? mesa
                    : null,

                metodo_pago: metodo,

                efectivo_recibido: metodo === 'efectivo'
                    ? efectivoRecibido.value
                    : null,

                articulos
            })
        });

        const tipoRespuesta =
            respuesta.headers.get('content-type') || '';

        if (!tipoRespuesta.includes('application/json')) {
            throw new Error(
                'No se recibió una respuesta válida del servidor.'
            );
        }

        const resultado = await respuesta.json();

        if (!respuesta.ok || !resultado.ok) {
            throw new Error(
                resultado.error ||
                'No se pudo registrar la venta.'
            );
        }

        const folio = resultado.orden_id;

        let textoExito =
            '¡Venta registrada correctamente!\n\n' +
            'Orden #' + folio + '\n' +
            'Total: $' + resultado.total + '\n' +
            'Estado: PAGADO';

        if (metodo === 'efectivo') {
            textoExito +=
                '\nCambio: $' + resultado.cambio;
        }

        alert(textoExito);

        // Preparar siguiente venta
        carrito = [];
        renderizarCarrito();

        $('nombreCliente').value = '';
        $('mesaId').value = '';
        $('tipoServicio').value = 'comer_aqui';
        $('contenedorMesa').hidden = false;

        metodoPago.value = 'efectivo';
        efectivoRecibido.value = '';
        contenedorEfectivo.hidden = false;

        actualizarCambio();

        mensajePedido.textContent =
            'Orden #' + folio +
            ' registrada y pagada correctamente.';

        mensajePedido.style.color = '#16803c';

        const enlaceTicket = document.createElement('a');

        enlaceTicket.href =
            `/caja/ordenes/${folio}/ticket`;

        enlaceTicket.target = '_blank';
        enlaceTicket.rel = 'noopener noreferrer';

        enlaceTicket.textContent =
            'Ver e imprimir ticket PDF';

        enlaceTicket.style.display = 'block';
        enlaceTicket.style.marginTop = '10px';
        enlaceTicket.style.fontWeight = 'bold';

        mensajePedido.appendChild(enlaceTicket);

    } catch (error) {
        console.error(
            'Error al cobrar:',
            error
        );

        mensajePedido.textContent = error.message;
        mensajePedido.style.color = '#c52f39';

        alert(
            'No se pudo confirmar la venta: ' +
            error.message
        );

    } finally {
        guardandoVenta = false;

        botonCobrar.disabled = false;
        botonCobrar.textContent = 'Revisar y cobrar';
    }
});

// ==========================================
// INICIALIZACIÓN
// ==========================================

contenedorEfectivo.hidden =
    metodoPago.value !== 'efectivo';

actualizarCambio();
renderizarCarrito();
