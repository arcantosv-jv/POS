// CSV con comillas, comas internas y saltos de línea dentro de campos.
function leerCSVProductos(texto) {
    const filas = [];
    let fila = [], campo = '', entreComillas = false, cerrada = false;
    const agregarCampo = () => { fila.push(campo.trim()); campo = ''; cerrada = false; };
    texto = texto.replace(/^\uFEFF/, '');
    for (let i = 0; i < texto.length; i++) {
        const c = texto[i];
        if (entreComillas) {
            if (c === '"' && texto[i + 1] === '"') { campo += '"'; i++; }
            else if (c === '"') { entreComillas = false; cerrada = true; }
            else campo += c;
        } else if (c === ',') agregarCampo();
        else if (c === '\n' || c === '\r') {
            agregarCampo();
            if (fila.some(valor => valor !== '')) filas.push(fila);
            fila = [];
            if (c === '\r' && texto[i + 1] === '\n') i++;
        } else if (c === '"' && !campo.trim() && !cerrada) { campo = ''; entreComillas = true; }
        else if (c === '"' || (cerrada && c.trim())) throw new Error('CSV inválido: revisa las comillas de los campos.');
        else campo += c;
    }
    if (entreComillas) throw new Error('CSV inválido: hay comillas sin cerrar.');
    agregarCampo();
    if (fila.some(valor => valor !== '')) filas.push(fila);
    if (!filas.length) throw new Error('El CSV está vacío.');
    filas.forEach((valores, indice) => {
        if (valores.length !== filas[0].length) throw new Error(`Registro ${indice + 1}: número de columnas incorrecto. Revisa las comas y comillas.`);
    });
    return filas;
}

const { ref, reactive, computed, watch } = Vue;

// Panel global: productos recientes, competencia mensual u oculto.
const PanelVentas = {
    props: ['token', 'activo'],
    template: `
        <slot v-if="modo === 'productos'"></slot>
        <section v-else-if="modo === 'competencia'" class="card competition-panel" aria-label="Competencia mensual entre sucursales">
            <div class="card-header"><h3>Competencia entre sucursales</h3></div>
            <p class="competition-period">{{ nombreMes }}</p>
            <p v-if="!hayVentas" class="competition-empty">Aún no hay ventas registradas este mes.</p>
            <div v-if="sucursales.length" class="competition-bars" role="list" aria-label="Sucursales ordenadas por ventas del mes">
                <div v-for="sucursal in sucursales" :key="sucursal.id" role="listitem" class="competition-row">
                    <div class="competition-label"><span>{{ sucursal.nombre }}</span><span v-if="sucursal.lider" class="competition-leader">En cabeza</span></div>
                    <div class="competition-track" aria-hidden="true"><div class="competition-bar" :class="{ 'is-leader': sucursal.lider }" :style="{ width: sucursal.barra + '%' }"></div></div>
                </div>
            </div>
            <p v-else class="competition-empty">No hay sucursales activas.</p>
        </section>
        <div v-else-if="error" class="card"><p role="status">{{ error }}</p><button class="btn btn-secondary btn-sm" @click="actualizar">Reintentar</button></div>
    `,
    data() { return { modo: null, sucursales: [], periodo: '', hayVentas: false, error: '', solicitud: 0, timer: null }; },
    computed: {
        nombreMes() {
            return this.periodo ? new Intl.DateTimeFormat('es-MX', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(this.periodo + '-01T12:00:00Z')) : '';
        }
    },
    methods: {
        async actualizar() {
            if (!this.token || !this.activo) return;
            const solicitud = ++this.solicitud;
            try {
                const res = await axios.get('/api/caracteristicas/panel-ventas', { headers: { Authorization: `Bearer ${this.token}` } });
                if (solicitud !== this.solicitud) return;
                this.modo = res.data.modo;
                this.sucursales = res.data.sucursales || [];
                this.periodo = res.data.periodo || '';
                this.hayVentas = res.data.hay_ventas || false;
                this.error = '';
            } catch (err) {
                if (solicitud !== this.solicitud) return;
                this.modo = null;
                this.sucursales = [];
                this.error = 'No se pudo actualizar el panel de ventas.';
            }
        },
        reiniciar() {
            this.solicitud++;
            this.modo = null;
            this.sucursales = [];
            this.error = '';
            this.actualizar();
        }
    },
    mounted() {
        this.actualizar();
        this.timer = setInterval(() => this.actualizar(), 30000);
        window.addEventListener('caracteristicas-actualizadas', this.reiniciar);
    },
    beforeUnmount() {
        clearInterval(this.timer);
        this.solicitud++;
        window.removeEventListener('caracteristicas-actualizadas', this.reiniciar);
    },
    watch: { activo() { this.reiniciar(); }, token() { this.reiniciar(); } }
};

const CaracteristicasView = {
    props: ['token'],
    template: `
        <section class="card features-panel">
            <div class="card-header"><h3>Panel del punto de venta</h3></div>
            <p>Elige qué se muestra debajo de la búsqueda de productos. Esta configuración aplica a todos los usuarios y sucursales.</p>
            <p v-if="cargando" role="status">Cargando configuración…</p>
            <fieldset :disabled="cargando || guardando || !disponible" class="features-options">
                <legend>Contenido del panel</legend>
                <label><input type="radio" v-model="modo" value="productos" name="panel-ventas"><span><strong>Productos recientes</strong><small>Muestra los productos para agregarlos rápidamente al carrito.</small></span></label>
                <label><input type="radio" v-model="modo" value="competencia" name="panel-ventas"><span><strong>Competencia mensual</strong><small>Compara el importe neto vendido por sucursal en el mes actual, sin mostrar cantidades. Las devoluciones se descuentan; los egresos no.</small></span></label>
                <label><input type="radio" v-model="modo" value="oculto" name="panel-ventas"><span><strong>Ocultar ambos</strong><small>Oculta productos recientes y la gráfica de competencia.</small></span></label>
            </fieldset>
            <fieldset :disabled="cargando || guardando || !disponible" class="features-options">
                <legend>Comisiones</legend>
                <label><input type="checkbox" v-model="comisionesHabilitadas"><span><strong>Habilitar Comisiones para empleados</strong><small>Permite registrar y consultar las comisiones de su sucursal. Admin conserva el acceso aunque esté desactivado.</small></span></label>
            </fieldset>
            <fieldset :disabled="cargando || guardando || !disponible" class="features-options"><legend>Apartados</legend><label><input type="checkbox" v-model="apartadosHabilitados"><span><strong>Habilitar Apartados para empleados</strong><small>Requiere permisos en Usuarios → Accesos. Admin conserva acceso.</small></span></label></fieldset>
            <p v-if="error" class="alert alert-danger" role="alert">{{ error }}</p>
            <p v-if="mensaje" class="alert alert-success" role="status">{{ mensaje }}</p>
            <button class="btn btn-primary" @click="guardar" :disabled="cargando || guardando || !disponible">{{ guardando ? 'Guardando…' : 'Guardar configuración' }}</button>
            <button v-if="!disponible && !cargando" class="btn btn-secondary" @click="cargar">Reintentar</button>
            <p class="cash-register-help">Los cambios se reflejan al abrir Ventas o, en pantallas abiertas, en un máximo de 30 segundos.</p>
        </section>
    `,
    data() { return { modo: 'productos', apartadosHabilitados: false, comisionesHabilitadas: false, cargando: true, guardando: false, disponible: false, error: '', mensaje: '' }; },
    methods: {
        async cargar() {
            this.cargando = true; this.error = ''; this.disponible = false;
            try {
                const res = await axios.get('/api/caracteristicas', { headers: { Authorization: `Bearer ${this.token}` } });
                this.apartadosHabilitados = !!res.data.apartados_habilitados; this.modo = res.data.panel_ventas; this.comisionesHabilitadas = !!res.data.comisiones_habilitadas; this.disponible = true;
            } catch (err) { this.error = err.response?.data?.error || 'No se pudo cargar la configuración'; }
            finally { this.cargando = false; }
        },
        async guardar() {
            if (this.guardando || !this.disponible) return;
            this.guardando = true; this.error = ''; this.mensaje = '';
            try {
                await axios.put('/api/caracteristicas', { panel_ventas: this.modo, apartados_habilitados: this.apartadosHabilitados, comisiones_habilitadas: this.comisionesHabilitadas }, { headers: { Authorization: `Bearer ${this.token}` } });
                this.mensaje = 'Configuración guardada para todas las sucursales.';
                window.dispatchEvent(new Event('caracteristicas-actualizadas'));
            } catch (err) { this.error = err.response?.data?.error || 'No se pudo guardar la configuración'; }
            finally { this.guardando = false; }
        }
    },
    mounted() { this.cargar(); }
};

// ============= COMPONENTE: VENTAS (Punto de Venta) =============
const VentasView = {
    components: { 'panel-ventas': PanelVentas },
    props: ['apiUrl', 'token', 'userSucursal', 'userRole', 'activo'],
    template: `
        <div class="grid grid-2" style="gap: 2rem;">
            <div>
                <div class="card">
                    <div class="card-header">
                        <h3>Buscar Productos</h3>
                    </div>
                    
                    <div class="search-box" style="position: relative;">
                        <div style="display: flex; gap: 0.5rem; margin-bottom: 0.5rem;">
                            <input 
                                v-model="searchQuery"
                                type="text"
                                placeholder="Escribe nombre, código o barras... (mín. 1 caracter)"
                                @input="buscarProductos"
                                @keyup.enter="buscarProductos"
                                style="flex: 1; padding: 0.75rem; border: 1px solid var(--gray-300); border-radius: 0.375rem;"
                            >
                            <button 
                                @click="buscarProductos" 
                                class="btn btn-primary" 
                                style="padding: 0.75rem 1rem; white-space: nowrap;"
                            >
                                🔍
                            </button>
                        </div>
                        
                        <div v-if="searchResults.length > 0" class="search-results">
                            <div v-if="$root.puede('ventas', 'crear')"
                                v-for="producto in searchResults" 
                                :key="producto.id"
                                class="search-result-item"
                                @click="agregarAlCarrito(producto)"
                                style="cursor: pointer;"
                            >
                                <div class="search-result-name">{{ producto.nombre }}</div>
                                <div class="search-result-code">Código: {{ producto.codigo }}</div>
                                <div class="search-result-price">
                                    <span v-if="producto.precio && producto.precio > 0">💵 \${{ producto.precio }}</span>
                                    <span v-else style="color: var(--warning);">⚠ Precio flexible</span>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                <panel-ventas ref="panelVentas" :token="token" :activo="activo">
                <div class="card">
                    <div class="card-header">
                        <h3>Productos Recientes</h3>
                    </div>
                    
                    <div v-if="loading" style="text-align: center; padding: 1rem;">
                        <span class="spinner"></span>
                    </div>
                    
                    <div v-else-if="productos.length === 0" style="padding: 1rem; text-align: center; color: var(--gray-600);">
                        No hay productos disponibles
                    </div>
                    
                    <div v-else style="max-height: auto; overflow-y: auto;">
                        <div v-if="$root.puede('ventas', 'crear')"
                            v-for="producto in productos.slice(0, 2)" 
                            :key="producto.id"
                            style="padding: 0.75rem; border-bottom: 1px solid var(--gray-200); cursor: pointer; transition: background-color 0.2s;"
                            @click="agregarAlCarrito(producto)"
                            @mouseover="$event.target.style.backgroundColor = 'var(--gray-100)'"
                            @mouseout="$event.target.style.backgroundColor = 'transparent'"
                        >
                            <div style="font-weight: 600; margin-bottom: 0.25rem;">{{ producto.nombre }}</div>
                            <div style="font-size: 0.875rem; color: var(--gray-600);">{{ producto.codigo }}</div>
                            <div style="font-weight: 500; color: var(--primary);">
                                <span v-if="producto.precio && producto.precio > 0">💵 \${{ producto.precio }}</span>
                                <span v-else style="color: var(--warning);">⚠ Precio flexible</span>
                            </div>
                        </div>
                    </div>
                </div>
                </panel-ventas>
            </div>

            <div>
                <div class="card" style="position: sticky; top: 80px;">
                    <div class="card-header">
                        <h3>🛒 Carrito</h3>
                        <button v-if="carrito.length > 0" @click="limpiarCarrito" class="btn btn-secondary btn-sm">Limpiar</button>
                    </div>
                    
                    <div v-if="carrito.length === 0" style="padding: 2rem; text-align: center; color: var(--gray-600);">
                        Carrito vacío
                    </div>

                    <div v-else style="max-height: 400px; overflow-y: auto; margin-bottom: 1rem;">
                        <div v-for="(item, index) in carrito" :key="index" class="cart-item">
                            <div class="cart-item-info">
                                <div class="cart-item-name">{{ item.nombre }}</div>
                                <div class="cart-item-price">\${{ item.precio }} c/u</div>
                            </div>
                            <div class="cart-item-qty">
                                <button @click="decrementarCantidad(index)">−</button>
                                <input v-model.number="item.cantidad" type="number" min="1" @change="actualizarCarrito">
                                <button @click="incrementarCantidad(index)">+</button>
                            </div>
                            <div style="font-weight: 600; min-width: 70px; text-align: right;">
                                \${{ (item.cantidad * item.precio).toFixed(2) }}
                            </div>
                            <button @click="removerDelCarrito(index)" class="btn btn-danger btn-sm">🗑</button>
                        </div>
                    </div>

                    <div class="cart-summary">
                        <div class="summary-row">
                            <span>Subtotal:</span>
                            <span>\${{ subtotal.toFixed(2) }}</span>
                        </div>
                        <div class="summary-row">
                            <span>Impuestos:</span>
                            <span>\${{ totalImpuestos.toFixed(2) }}</span>
                        </div>
                        <div class="summary-row total">
                            <span>TOTAL:</span>
                            <span>\${{ total.toFixed(2) }}</span>
                        </div>

                        <div class="form-group" style="margin-top: 1rem;">
                            <label for="forma-pago">Forma de Pago</label>
                            <select v-model="formaPago" @change="manejarCambioFormaPago" id="forma-pago" name="forma_pago" style="width: 100%; padding: 0.5rem;">
                                <option value="efectivo">💵 Efectivo</option>
                                <option value="tarjeta">💳 Tarjeta</option>
                                <option value="transferencia">🏦 Transferencia</option>
                                <option value="mixto">🔀 Mixto</option>
                            </select>
                        </div>

                        <button 
                            v-if="carrito.length > 0"
                            @click="registrarVenta"
                            class="btn btn-success"
                            style="width: 100%; margin-top: 1rem;"
                            :disabled="procesandoVenta"
                        >
                            <span v-if="!procesandoVenta">✓ Cobrar \${{ total.toFixed(2) }}</span>
                            <span v-else><span class="spinner"></span> Procesando...</span>
                        </button>
                    </div>
                </div>

                <div v-if="ventaExitosa" class="alert alert-success" style="margin-top: 1rem;">
                    ✓ Venta registrada: {{ ventaExitosa }}
                    <button @click="imprimirTicket" class="btn btn-primary btn-sm" style="margin-top: 0.5rem; width: 100%;">
                        🖨 Imprimir Ticket
                    </button>
                </div>

                <div v-if="error" class="alert alert-danger" style="margin-top: 1rem;">
                    {{ error }}
                </div>
            </div>

            <!-- Modal de pago mixto -->
            <div v-if="mostrarModalPagoMixto" class="modal-overlay" style="z-index: 1001;">
                <div class="modal" style="max-width: 500px;">
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 1.5rem;">
                        <h3 style="margin: 0;">💰 Pago Mixto</h3>
                        <button @click="cerrarModalPagoMixto" class="modal-close">✕</button>
                    </div>

                    <div style="background-color: var(--gray-100); padding: 1rem; border-radius: 0.375rem; margin-bottom: 1.5rem;">
                        <div style="font-size: 0.875rem; color: var(--gray-600); margin-bottom: 0.5rem;">Total a cobrar:</div>
                        <div style="font-size: 1.5rem; font-weight: 700; color: var(--primary);">\${{ total.toFixed(2) }}</div>
                    </div>

                    <div style="margin-bottom: 1.5rem;">
                        <div style="margin-bottom: 1rem;">
                            <label style="display: block; font-size: 0.875rem; font-weight: 600; margin-bottom: 0.5rem;">💵 Efectivo</label>
                            <input v-model.number="pagosMixtos.efectivo" type="number" step="0.01" min="0" style="width: 100%; padding: 0.5rem; border: 1px solid var(--gray-300); border-radius: 0.375rem;">
                        </div>
                        <div style="margin-bottom: 1rem;">
                            <label style="display: block; font-size: 0.875rem; font-weight: 600; margin-bottom: 0.5rem;">💳 Tarjeta</label>
                            <input v-model.number="pagosMixtos.tarjeta" type="number" step="0.01" min="0" style="width: 100%; padding: 0.5rem; border: 1px solid var(--gray-300); border-radius: 0.375rem;">
                        </div>
                        <div style="margin-bottom: 1rem;">
                            <label style="display: block; font-size: 0.875rem; font-weight: 600; margin-bottom: 0.5rem;">🏦 Transferencia</label>
                            <input v-model.number="pagosMixtos.transferencia" type="number" step="0.01" min="0" style="width: 100%; padding: 0.5rem; border: 1px solid var(--gray-300); border-radius: 0.375rem;">
                        </div>
                    </div>

                    <div style="background-color: var(--gray-100); padding: 1rem; border-radius: 0.375rem; margin-bottom: 1.5rem;">
                        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.5rem;">
                            <span>Total ingresado:</span>
                            <span style="font-weight: 700;">\${{ totalPagosMixtos.toFixed(2) }}</span>
                        </div>
                        <div style="display: flex; justify-content: space-between; align-items: center;">
                            <span>Diferencia:</span>
                            <span :style="{fontWeight: '700', color: Math.abs(diferenciaPagosMixtos) < 0.01 ? 'var(--success)' : 'var(--warning)'}">
                                \${{ diferenciaPagosMixtos.toFixed(2) }}
                            </span>
                        </div>
                    </div>

                    <div style="display: flex; gap: 0.5rem;">
                        <button @click="cerrarModalPagoMixto" class="btn btn-secondary" style="flex: 1;">Cancelar</button>
                        <button @click="guardarPagoMixto" class="btn btn-success" style="flex: 1;" :disabled="Math.abs(diferenciaPagosMixtos) >= 0.01">
                            ✓ Confirmar
                        </button>
                    </div>
                </div>
            </div>

            <!-- Modal de precio flexible -->
            <div v-if="mostrarModalPrecioFlexible" class="modal-overlay">
                <div class="modal">
                    <div class="modal-header">
                        <h2>{{ Number(productoSinPrecio?.precio || 0) > 0 ? 'Precio para esta venta' : 'Ingresa el Precio' }}</h2>
                        <button @click="mostrarModalPrecioFlexible = false" class="modal-close">✕</button>
                    </div>
                    <div class="modal-body" v-if="productoSinPrecio">
                        <div style="margin-bottom: 1.5rem;">
                            <p><strong>Producto:</strong> {{ productoSinPrecio.nombre }}</p>
                            <p><strong>Código:</strong> {{ productoSinPrecio.codigo }}</p>
                            <p v-if="Number(productoSinPrecio.precio || 0) > 0">Precio de catálogo: {{ productoSinPrecio.precio }}. El cambio aplica únicamente a esta venta.</p>
                        </div>
                        <div class="form-group">
                            <label for="precio-flexible">Precio ($)</label>
                            <input 
                                v-model.number="precioFlexible" 
                                id="precio-flexible"
                                name="precio_flexible"
                                type="number" 
                                step="0.01" 
                                min="0.01"
                                placeholder="Ej: 10.99"
                                style="width: 100%; padding: 0.75rem; border: 2px solid var(--primary); border-radius: 0.375rem; font-size: 1.1rem;"
                            >
                        </div>
                    </div>
                    <div class="modal-footer">
                        <button @click="mostrarModalPrecioFlexible = false" class="btn btn-secondary">Cancelar</button>
                        <button v-if="$root.puede('ventas', 'crear')" @click="agregarProductoFlexibleAlCarrito" class="btn btn-success">Agregar al Carrito</button>
                    </div>
                </div>
            </div>
        </div>
    `,
    data() {
        return {
            carrito: [],
            productos: [],
            searchQuery: '',
            searchResults: [],
            formaPago: 'efectivo',
            loading: true,
            procesandoVenta: false,
            error: '',
            ventaExitosa: '',
            ultimaVentaId: '',
            mostrarModalPrecioFlexible: false,
            productoSinPrecio: null,
            precioFlexible: 0,
            productosConStockInsuficiente: {}, // Rastrear avisos de stock por ID de producto
            mostrarModalPagoMixto: false,
            pagosMixtos: {
                efectivo: 0,
                tarjeta: 0,
                transferencia: 0
            }
        };
    },
    computed: {
        subtotal() {
            return this.carrito.reduce((sum, item) => sum + (item.cantidad * item.precio), 0);
        },
        totalImpuestos() {
            return this.carrito.reduce((sum, item) => {
                const impuesto = item.impuesto || 0;
                return sum + (item.cantidad * item.precio * impuesto / 100);
            }, 0);
        },
        total() {
            return this.subtotal + this.totalImpuestos;
        },
        totalPagosMixtos() {
            const efe = Number(this.pagosMixtos.efectivo) || 0;
            const tarj = Number(this.pagosMixtos.tarjeta) || 0;
            const trans = Number(this.pagosMixtos.transferencia) || 0;
            return efe + tarj + trans;
        },
        diferenciaPagosMixtos() {
            return this.totalPagosMixtos - this.total;
        }
    },
    methods: {
        async cargarProductos() {
            try {
                const response = await axios.get(
                    `${window.location.origin}/api/productos?per_page=9999`,
                    { headers: { Authorization: `Bearer ${this.token}` } }
                );
                this.productos = response.data.productos || [];
            } catch (err) {
                this.error = 'Error cargando productos';
                console.error(err);
            } finally {
                this.loading = false;
            }
        },
        async buscarProductos() {
            if (this.searchQuery.length < 1) {
                this.searchResults = [];
                return;
            }
            
            try {
                const response = await axios.get(
                    `${window.location.origin}/api/productos/buscar`,
                    {
                        params: { 
                            q: this.searchQuery,
                            sucursal_id: this.userSucursal
                        },
                        headers: { Authorization: `Bearer ${this.token}` }
                    }
                );
                this.searchResults = response.data;
            } catch (err) {
                console.error(err);
            }
        },
        agregarAlCarrito(producto) {
            // El precio fijo solo se puede ajustar con permiso explícito.
            if (producto.precio == null || Number(producto.precio) === 0 || this.$root?.puede('ventas', 'modificar_precio')) {
                this.productoSinPrecio = producto;
                this.precioFlexible = Number(producto.precio || 0);
                this.mostrarModalPrecioFlexible = true;
                return;
            }
            
            // Validar stock si es admin
            if (this.userRole === 'admin') {
                this.validarStockProducto(producto);
            }
            
            const precio = parseFloat(producto.precio);
            const existe = this.carrito.find(item => item.id === producto.id && item.precio === precio);
            if (existe) {
                existe.cantidad++;
            } else {
                this.carrito.push({
                    id: producto.id,
                    nombre: producto.nombre,
                    codigo: producto.codigo,
                    precio,
                    impuesto: parseFloat(producto.impuesto || 0),
                    cantidad: 1
                });
            }
            this.searchQuery = '';
            this.searchResults = [];
            this.error = '';
        },
        async validarStockProducto(producto) {
            try {
                const response = await axios.get(
                    `${window.location.origin}/api/ventas/validar-stock/${producto.id}`,
                    {
                        params: { cantidad: 1 },
                        headers: { Authorization: `Bearer ${this.token}` }
                    }
                );
                
                if (!response.data.hay_stock) {
                    // Admin ve el aviso de stock insuficiente
                    this.productosConStockInsuficiente[producto.id] = {
                        nombre: producto.nombre,
                        disponible: response.data.cantidad_disponible,
                        solicitado: response.data.cantidad_solicitada,
                        falta: response.data.falta
                    };
                    
                    this.error = `⚠️ Stock insuficiente para ${producto.nombre}. Disponible: ${response.data.cantidad_disponible}. Falta: ${response.data.falta}`;
                }
            } catch (err) {
                console.error('Error validando stock:', err);
            }
        },
        agregarProductoFlexibleAlCarrito() {
            const precio = parseFloat(this.precioFlexible);
            if (Number(this.productoSinPrecio?.precio || 0) > 0 && precio !== Number(this.productoSinPrecio.precio) && !this.$root?.puede('ventas', 'modificar_precio')) {
                this.error = 'No tienes permiso para modificar el precio al vender.';
                return;
            }
            if (!Number.isFinite(precio) || precio < 0 || Math.abs(precio * 100 - Math.round(precio * 100)) > 0.000001) {
                this.error = 'Ingresa un precio válido (mayor o igual a 0)';
                return;
            }
            
            // Cada importe conserva su propio renglón, aunque sea el mismo producto.
            const existe = this.carrito.find(item => item.id === this.productoSinPrecio.id && item.precio === precio);
            if (existe) {
                existe.cantidad++;
            } else {
                this.carrito.push({
                    id: this.productoSinPrecio.id,
                    nombre: this.productoSinPrecio.nombre,
                    codigo: this.productoSinPrecio.codigo,
                    precio,
                    impuesto: parseFloat(this.productoSinPrecio.impuesto || 0),
                    cantidad: 1
                });
            }
            
            this.mostrarModalPrecioFlexible = false;
            this.productoSinPrecio = null;
            this.precioFlexible = 0;
            this.searchQuery = '';
            this.searchResults = [];
            this.error = '';
        },

        removerDelCarrito(index) {
            this.carrito.splice(index, 1);
        },
        async incrementarCantidad(index) {
            const item = this.carrito[index];
            const nuevaCantidad = item.cantidad + 1;
            
            // Validar stock si es admin
            if (this.userRole === 'admin') {
                try {
                    const response = await axios.get(
                        `${window.location.origin}/api/ventas/validar-stock/${item.id}`,
                        {
                            params: { cantidad: nuevaCantidad },
                            headers: { Authorization: `Bearer ${this.token}` }
                        }
                    );
                    
                    if (!response.data.hay_stock) {
                        this.error = `⚠️ Stock insuficiente para ${item.nombre}. Disponible: ${response.data.cantidad_disponible}. Solicitado: ${nuevaCantidad}`;
                        return; // No incrementar si no hay stock
                    }
                } catch (err) {
                    console.error('Error validando stock:', err);
                }
            }
            
            item.cantidad++;
        },
        decrementarCantidad(index) {
            if (this.carrito[index].cantidad > 1) {
                this.carrito[index].cantidad--;
            }
        },
        actualizarCarrito() {
            // Se actualiza automáticamente
        },
        limpiarCarrito() {
            this.carrito = [];
            this.error = '';
            this.ventaExitosa = '';
        },
        manejarCambioFormaPago() {
            if (this.formaPago === 'mixto') {
                // Reiniciar los pagos
                this.pagosMixtos = {
                    efectivo: 0,
                    tarjeta: 0,
                    transferencia: 0
                };
                this.mostrarModalPagoMixto = true;
            }
        },
        guardarPagoMixto() {
            if (Math.abs(this.diferenciaPagosMixtos) < 0.01) {
                this.mostrarModalPagoMixto = false;
                this.error = '';
            } else {
                this.error = `El total de pagos ($${this.totalPagosMixtos.toFixed(2)}) no coincide con el total de la venta ($${this.total.toFixed(2)})`;
            }
        },
        cerrarModalPagoMixto() {
            this.mostrarModalPagoMixto = false;
            this.formaPago = 'efectivo';
            this.pagosMixtos = { efectivo: 0, tarjeta: 0, transferencia: 0 };
        },
        async registrarVenta() {
            if (this.carrito.length === 0) return;
            
            // Validar pago mixto si es aplicable
            if (this.formaPago === 'mixto') {
                if (Math.abs(this.diferenciaPagosMixtos) >= 0.01) {
                    this.error = `El total de pagos ($${this.totalPagosMixtos.toFixed(2)}) no coincide con el total de la venta ($${this.total.toFixed(2)})`;
                    return;
                }
            }
            
            this.procesandoVenta = true;
            this.error = '';
            
            try {
                const detalles = this.carrito.map(item => ({
                    producto_id: item.id,
                    cantidad: item.cantidad,
                    precio: item.precio  // Enviar precio (puede ser personalizado)
                }));

                const ventaData = {
                    detalles,
                    forma_pago: this.formaPago
                };

                // Si es pago mixto, agregar los detalles de los pagos
                if (this.formaPago === 'mixto') {
                    ventaData.pagos_mixtos = this.pagosMixtos;
                }

                const response = await axios.post(
                    `${window.location.origin}/api/ventas`,
                    ventaData,
                    { headers: { Authorization: `Bearer ${this.token}` } }
                );

                this.$refs.panelVentas?.actualizar();
                this.ultimaVentaId = response.data.venta.id;
                this.ventaExitosa = response.data.venta.numero_venta;
                this.carrito = [];
                this.formaPago = 'efectivo';
                this.pagosMixtos = { efectivo: 0, tarjeta: 0, transferencia: 0 };
            } catch (err) {
                this.error = err.response?.data?.error || 'Error registrando venta';
            } finally {
                this.procesandoVenta = false;
            }
        },
        async imprimirTicket() {
            try {
                const response = await axios.get(
                    `${window.location.origin}/api/ventas/${this.ultimaVentaId}/ticket`,
                    { headers: { Authorization: `Bearer ${this.token}` } }
                );
                
                const ticket = response.data;
                const contenido = this.generarHTMLTicket(ticket);
                
                const ventana = window.open('', '', 'width=400,height=600');
                ventana.document.write(contenido);
                ventana.document.close();
                ventana.print();
            } catch (err) {
                alert('Error generando ticket');
            }
        },
        generarHTMLTicket(ticket) {
            let html = `
                <html>
                <head>
                    <style>
                        body { font-family: monospace; font-size: 12px; padding: 10px; }
                        h1 { text-align: center; font-size: 18px; }
                        .separator { border-bottom: 1px dashed #000; margin: 10px 0; }
                        .item { display: flex; justify-content: space-between; }
                        .total { font-weight: bold; font-size: 14px; }
                    </style>
                </head>
                <body>
                    <h1>TICKET</h1>
                    <p><strong>Venta:</strong> ${ticket.numero_venta}</p>
                    <p><strong>Sucursal:</strong> ${ticket.sucursal}</p>
                    <p><strong>Dirección:</strong> ${ticket.direccion}</p>
                    <p><strong>Fecha:</strong> ${ticket.fecha}</p>
                    <p><strong>Cajero:</strong> ${ticket.cajero}</p>
                    <div class="separator"></div>
                    <h3>Productos</h3>
            `;
            
            ticket.detalles.forEach(detalle => {
                html += `
                    <div class="item">
                        <span>${detalle.producto}</span>
                        <span>${detalle.cantidad}x</span>
                        <span>$${detalle.subtotal.toFixed(2)}</span>
                    </div>
                `;
            });
            
            html += `
                    <div class="separator"></div>
                    <div class="item">
                        <span>SUBTOTAL:</span>
                        <span>$${ticket.subtotal.toFixed(2)}</span>
                    </div>
                    <div class="item">
                        <span>IMPUESTOS:</span>
                        <span>$${ticket.total_impuestos.toFixed(2)}</span>
                    </div>
                    <div class="item total" style="font-size: 16px; margin-top: 10px;">
                        <span>TOTAL:</span>
                        <span>$${ticket.total.toFixed(2)}</span>
                    </div>
                    <p style="text-align: center; margin-top: 20px;">Forma de Pago: ${ticket.forma_pago.toUpperCase()}</p>
                    <p style="text-align: center;">Gracias por su compra</p>
                </body>
                </html>
            `;
            return html;
        }
    },
    mounted() {
        if (this.token) {
            this.cargarProductos();
        }
    }
};

// ============= COMPONENTE: PRODUCTOS (Admin) =============
const ProductosView = {
    props: ['apiUrl', 'token'],
    template: `
        <div>
            <div class="card">
                <div class="card-header">
                    <h3>Gestión de Productos</h3>
                    <div class="btn-group">
                        <button v-if="$root.puede('productos', 'crear')" @click="mostrarFormulario = !mostrarFormulario" class="btn btn-primary">
                            {{ mostrarFormulario ? '← Ocultar' : '+ Nuevo Producto' }}
                        </button>
                        <button @click="abrirModalExportacion" class="btn btn-secondary" :disabled="loading || productos.length === 0">
                            📥 Exportar CSV
                        </button>
                        <button v-if="$root.puede('productos', 'importar')" @click="mostrarImportacion = !mostrarImportacion" class="btn btn-success">
                            📤 Importar Excel/CSV
                        </button>
                    </div>
                </div>

                <!-- Formulario de nuevo/editar producto -->
                <div v-if="mostrarFormulario" style="background-color: var(--gray-50); padding: 1.5rem; border-radius: 0.375rem; margin-bottom: 1.5rem;">
                    <h4 style="margin-bottom: 1rem;">{{ editandoProductoId ? 'Editar Producto' : 'Nuevo Producto' }}</h4>
                    <div class="grid grid-3">
                        <div class="form-group">
                            <label for="producto-codigo">Código</label>
                            <input v-model="nuevoProducto.codigo" id="producto-codigo" name="producto_codigo" type="text" required>
                        </div>
                        <div class="form-group">
                            <label for="producto-nombre">Nombre</label>
                            <input v-model="nuevoProducto.nombre" id="producto-nombre" name="producto_nombre" type="text" required>
                        </div>
                        <div class="form-group">
                            <label for="producto-precio">Precio (opcional)</label>
                            <input v-model.number="nuevoProducto.precio" id="producto-precio" name="producto_precio" type="number" step="0.01">
                        </div>
                    </div>
                    <div class="grid grid-3">
                        <div v-if="$root.userRole === 'admin'" class="form-group">
                            <label for="producto-costo-compra">Precio de compra (opcional)</label>
                            <input v-model.number="nuevoProducto.costo_compra" id="producto-costo-compra" name="producto_costo_compra" type="number" min="0" max="99999999.99" step="0.01" placeholder="Sin costo registrado">
                        </div>
                        <div class="form-group">
                            <label for="producto-impuesto">Impuesto (%)</label>
                            <input v-model.number="nuevoProducto.impuesto" id="producto-impuesto" name="producto_impuesto" type="number" step="0.01" min="0">
                        </div>
                        <div class="form-group">
                            <label for="producto-codigo-barras">Código de Barras</label>
                            <input v-model="nuevoProducto.codigo_barras" id="producto-codigo-barras" name="producto_codigo_barras" type="text">
                        </div>
                        <div class="form-group">
                            <label for="subcategoria">Subcategoría</label>
                            <select v-model="nuevoProducto.subcategoria_id" id="subcategoria" name="subcategoria" required>
                                <option value="">Selecciona subcategoría</option>
                                <option v-for="sub in subcategorias" :key="sub.id" :value="sub.id">
                                    {{ sub.nombre }}
                                </option>
                            </select>
                        </div>
                    </div>
                    <div class="form-group">
                        <label for="producto-descripcion">Descripción</label>
                        <textarea v-model="nuevoProducto.descripcion" id="producto-descripcion" name="producto_descripcion" rows="3"></textarea>
                    </div>
                    <div v-if="error" class="alert alert-danger">{{ error }}</div>
                    <div class="btn-group">
                        <button v-if="$root.puede('productos', 'crear') || $root.puede('productos', 'editar')" @click="guardarProducto" class="btn btn-success">
                            {{ editandoProductoId ? 'Actualizar' : 'Guardar' }} Producto
                        </button>
                        <button @click="cancelarEdicion" class="btn btn-secondary">Cancelar</button>
                    </div>
                </div>

                <!-- Importación de CSV/Excel -->
                <div v-if="mostrarImportacion" style="background-color: var(--gray-50); padding: 1.5rem; border-radius: 0.375rem; margin-bottom: 1.5rem;">
                    <h4 style="margin-bottom: 1rem;">Importar Productos desde CSV</h4>
                    <p style="margin-bottom: 1rem; color: var(--gray-600);">
                        📋 Carga un archivo CSV (.csv) con las siguientes columnas: 
                        <code style="background: var(--gray-100); padding: 0.25rem 0.5rem; border-radius: 0.25rem;">REF, Nombre, Categoria, Precio, En inventario</code>
                    </p>
                    <div class="form-group">
                        <label for="archivo-importacion">Archivo CSV</label>
                        <input 
                            id="archivo-importacion"
                            name="archivo_importacion"
                            type="file" 
                            accept=".csv"
                            @change="manejarCargaArchivo"
                            style="width: 100%; padding: 0.5rem; border: 2px dashed var(--primary); border-radius: 0.375rem;"
                        >
                        <small style="display: block; margin-top: 0.5rem; color: var(--gray-600);">
                            💡 Solo archivos CSV. Si tienes Excel, conviértelo así: Archivo → Exportar → CSV
                        </small>
                    </div>
                    </div>
                    <div v-if="archivoSeleccionado" style="margin-bottom: 1rem;">
                        <p>📄 {{ archivoSeleccionado.name }}</p>
                        <div class="form-group">
                            <label for="sucursal-importacion">
                                Sucursal para el stock
                                <span v-if="sucursalImportacion" style="color: green; font-weight: bold;">
                                    ✓ (Detectada automáticamente)
                                </span>
                            </label>
                            <select v-model="sucursalImportacion" id="sucursal-importacion" name="sucursal_importacion" required>
                                <option value="">Selecciona sucursal</option>
                                <option v-for="suc in sucursales" :key="suc.id" :value="suc.id">
                                    {{ suc.nombre }}
                                </option>
                            </select>
                            <small style="display: block; margin-top: 0.5rem; color: var(--gray-600);">
                                💡 Formato sugerido de archivo: <code style="background: var(--gray-100); padding: 0.25rem 0.5rem; border-radius: 0.25rem;">productos_Sucursal_Centro.csv</code>
                            </small>
                        </div>
                        <button v-if="$root.puede('productos', 'importar')" @click="procesarImportacion" class="btn btn-success" :disabled="importandoProductos || !sucursalImportacion">
                            <span v-if="!importandoProductos">✓ Importar Productos</span>
                            <span v-else><span class="spinner"></span> Procesando...</span>
                        </button>
                    </div>
                    <div v-if="mensajeImportacion" :class="['alert', 'alert-' + tipoMensajeImportacion]">
                        {{ mensajeImportacion }}
                    </div>
                </div>

                <!-- Búsqueda y filtros -->
                <div style="margin-bottom: 1rem;">
                    <div style="display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 1rem; margin-bottom: 1rem;">
                        <div class="form-group">
                            <label for="buscar-productos-productos">Buscar Producto</label>
                            <input 
                                v-model="busquedaProducto"
                                id="buscar-productos-productos"
                                name="buscar_productos_productos"
                                type="text"
                                placeholder="Nombre o código..."
                            >
                        </div>
                        <div class="form-group">
                            <label for="categoria-selector-productos">Categoría</label>
                            <select v-model="categoriaSeleccionada" id="categoria-selector-productos" name="categoria_selector_productos">
                                <option value="">Todas</option>
                                <option v-for="cat in categorias" :key="cat.id" :value="cat.id">
                                    {{ cat.nombre }}
                                </option>
                            </select>
                        </div>
                        <div class="form-group">
                            <label for="subcategoria-selector-productos">Subcategoría</label>
                            <select v-model="subcategoriaSeleccionada" id="subcategoria-selector-productos" name="subcategoria_selector_productos">
                                <option value="">Todas</option>
                                <option v-for="subcat in subcategoriasFiltradasPorCategoria" :key="subcat.id" :value="subcat.id">
                                    {{ subcat.nombre }}
                                </option>
                            </select>
                        </div>
                    </div>
                    <div style="display: flex; gap: 0.5rem;">
                        <button @click="aplicarFiltros" class="btn btn-primary" style="padding: 0.625rem 1.25rem;">
                            🔍 Buscar/Filtrar
                        </button>
                        <button @click="limpiarFiltros" class="btn" style="padding: 0.625rem 1.25rem;">
                            ✕ Limpiar Filtros
                        </button>
                    </div>
                </div>

                <!-- Tabla de productos -->
                <div v-if="loading" style="text-align: center; padding: 2rem;">
                    <span class="spinner"></span>
                </div>
                <div v-else-if="productosFiltrados.length === 0" style="padding: 2rem; text-align: center; color: var(--gray-600);">
                    No hay productos
                </div>
                <div v-else style="overflow-x: auto;">
                    <table>
                        <thead>
                            <tr>
                                <th>Código</th>
                                <th>Nombre</th>
                                <th>Categoría</th>
                                <th>Subcategoría</th>
                                <th>Precio</th>
                                <th>Impuesto</th>
                                <th>Acciones</th>
                            </tr>
                        </thead>
                        <tbody>
                            <tr v-for="producto in productosFiltrados" :key="producto.id">
                                <td>{{ producto.codigo }}</td>
                                <td>{{ producto.nombre }}</td>
                                <td>{{ obtenerCategoria(producto) }}</td>
                                <td>{{ obtenerSubcategoria(producto) }}</td>
                                <td>
                                    <span v-if="producto.precio && producto.precio > 0">\${{ producto.precio }}</span>
                                    <template v-else>
                                        <button v-if="$root.puede('productos', 'editar')" @click="abrirModalPrecio(producto)" class="btn btn-warning btn-sm" style="background-color: #ffc107; color: #000;">
                                            ⚠ Sin precio
                                        </button>
                                        <span v-else>Sin precio</span>
                                    </template>
                                </td>
                                <td>{{ producto.impuesto }}%</td>
                                <td>
                                    <button v-if="$root.puede('productos', 'editar')" class="btn btn-primary btn-sm" @click="editarProducto(producto)">Editar</button>
                                    <button v-if="$root.puede('productos', 'eliminar')" class="btn btn-danger btn-sm" @click="eliminarProducto(producto.id)">Eliminar</button>
                                </td>
                            </tr>
                        </tbody>
                    </table>
                </div>
                
                <!-- Modal para exportar productos -->
                <div v-if="mostrarModalExportacion" class="modal-overlay" @click.self="mostrarModalExportacion = false">
                    <div class="modal" style="max-width: 640px; max-height: 90vh; overflow-y: auto;" role="dialog" aria-modal="true" aria-labelledby="modal-exportar-productos-titulo">
                        <div class="modal-header">
                            <h2 id="modal-exportar-productos-titulo">Exportar productos</h2>
                            <button class="modal-close" type="button" @click="mostrarModalExportacion = false" aria-label="Cerrar">×</button>
                        </div>
                        <div class="modal-body">
                            <p>Selecciona los campos que quieres incluir en el archivo CSV.</p>
                            <label style="display: flex; align-items: center; gap: 0.5rem; margin-bottom: 1rem; font-weight: 600;">
                                <input
                                    type="checkbox"
                                    :checked="camposExportacion.length === camposExportables.length"
                                    @change="alternarTodosCampos($event.target.checked)"
                                >
                                Todos los campos
                            </label>
                            <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 0.75rem;">
                                <label v-for="campo in camposExportables" :key="campo.key" style="display: flex; align-items: center; gap: 0.5rem;">
                                    <input type="checkbox" v-model="camposExportacion" :value="campo.key">
                                    {{ campo.label }}
                                </label>
                            </div>
                            <p style="margin: 1rem 0 0; color: var(--gray-600);">
                                {{ productos.length }} productos · {{ camposExportacion.length }} campos seleccionados
                            </p>
                        </div>
                        <div class="modal-footer">
                            <button class="btn btn-secondary" type="button" @click="mostrarModalExportacion = false">Cancelar</button>
                            <button class="btn btn-primary" type="button" @click="exportarProductosCsv" :disabled="camposExportacion.length === 0">
                                Descargar CSV
                            </button>
                        </div>
                    </div>
                </div>

                <!-- Modal para agregar precio -->
                <div v-if="mostrarModalPrecio" style="position: fixed; top: 0; left: 0; width: 100%; height: 100%; background-color: rgba(0,0,0,0.5); display: flex; align-items: center; justify-content: center; z-index: 1000;">
                    <div style="background-color: white; padding: 2rem; border-radius: 0.5rem; box-shadow: 0 4px 6px rgba(0,0,0,0.1); max-width: 500px; width: 90%;">
                        <h3 style="margin-top: 0; margin-bottom: 1rem;">Agregar Precio</h3>
                        <div style="margin-bottom: 1rem;">
                            <p style="margin: 0 0 0.5rem 0; font-weight: 600;">Producto: {{ productoParaPrecio?.nombre }}</p>
                            <p style="margin: 0 0 1rem 0; color: var(--gray-600); font-size: 0.875rem;">Código: {{ productoParaPrecio?.codigo }}</p>
                        </div>
                        <div class="form-group" style="margin-bottom: 1.5rem;">
                            <label for="modal-precio-input">Precio</label>
                            <input 
                                v-model.number="precioIngresado"
                                id="modal-precio-input"
                                name="modal_precio_input"
                                type="number" 
                                step="0.01"
                                min="0"
                                placeholder="Ej: 100, 50.50, 0"
                            >
                        </div>
                        <div style="display: flex; gap: 0.5rem; justify-content: flex-end;">
                            <button @click="cerrarModalPrecio" class="btn" style="padding: 0.625rem 1.25rem;">
                                Cancelar
                            </button>
                            <button v-if="$root.puede('productos', 'editar')" @click="guardarPrecio" class="btn btn-primary" style="padding: 0.625rem 1.25rem;">
                                Guardar Precio
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    `,
    data() {
        return {
            productos: [],
            subcategorias: [],
            categorias: [],
            sucursales: [],
            mostrarFormulario: false,
            mostrarImportacion: false,
            loading: true,
            busquedaProducto: '',
            categoriaSeleccionada: '',
            subcategoriaSeleccionada: '',
            filtrosAplicados: {
                busqueda: '',
                categoria: '',
                subcategoria: ''
            },
            editandoProductoId: null,
            error: '',
            nuevoProducto: {
                codigo: '',
                nombre: '',
                precio: 0,
                costo_compra: '',
                impuesto: 0,
                codigo_barras: '',
                subcategoria_id: '',
                descripcion: ''
            },
            archivoSeleccionado: null,
            sucursalImportacion: '',
            importandoProductos: false,
            mensajeImportacion: '',
            tipoMensajeImportacion: 'success',
            mostrarModalPrecio: false,
            productoParaPrecio: null,
            precioIngresado: 0,
            mostrarModalExportacion: false,
            camposExportables: [
                { key: 'id', label: 'ID' },
                { key: 'codigo', label: 'Código' },
                { key: 'nombre', label: 'Nombre' },
                { key: 'descripcion', label: 'Descripción' },
                { key: 'precio', label: 'Precio' },
                { key: 'impuesto', label: 'Impuesto (%)' },
                { key: 'codigo_barras', label: 'Código de barras' },
                { key: 'categoria', label: 'Categoría' },
                { key: 'subcategoria', label: 'Subcategoría' },
                { key: 'activo', label: 'Estado' }
            ],
            camposExportacion: []
        };
    },
    computed: {
        subcategoriasFiltradasPorCategoria() {
            if (!this.categoriaSeleccionada) return this.subcategorias;
            return this.subcategorias.filter(sub => sub.categoria_id === this.categoriaSeleccionada);
        },
        productosFiltrados() {
            return this.productos.filter(p => {
                // Filtrar por búsqueda
                const coincideBusqueda = !this.filtrosAplicados.busqueda || 
                    p.nombre.toLowerCase().includes(this.filtrosAplicados.busqueda.toLowerCase()) ||
                    p.codigo.toLowerCase().includes(this.filtrosAplicados.busqueda.toLowerCase());
                
                // Filtrar por categoría
                const coincideCategoria = !this.filtrosAplicados.categoria || 
                    p.categoria_id === this.filtrosAplicados.categoria;
                
                // Filtrar por subcategoría
                const coincideSubcategoria = !this.filtrosAplicados.subcategoria || 
                    p.subcategoria_id === this.filtrosAplicados.subcategoria;
                
                return coincideBusqueda && coincideCategoria && coincideSubcategoria;
            });
        }
    },
    methods: {
        abrirModalExportacion() {
            this.camposExportacion = this.camposExportables.map(campo => campo.key);
            this.mostrarModalExportacion = true;
        },
        alternarTodosCampos(seleccionarTodos) {
            this.camposExportacion = seleccionarTodos
                ? this.camposExportables.map(campo => campo.key)
                : [];
        },
        exportarProductosCsv() {
            const campos = this.camposExportables.filter(campo => this.camposExportacion.includes(campo.key));
            if (campos.length === 0 || this.productos.length === 0) return;

            const obtenerValor = (producto, campo) => {
                if (campo === 'categoria') return this.obtenerCategoria(producto);
                if (campo === 'subcategoria') return this.obtenerSubcategoria(producto);
                if (campo === 'activo') return producto.is_active ? 'Activo' : 'Inactivo';
                return producto[campo] ?? '';
            };
            const filas = [
                campos.map(campo => campo.label),
                ...this.productos.map(producto => campos.map(campo => obtenerValor(producto, campo.key)))
            ];
            const contenidoCsv = '\uFEFF' + filas.map(fila => fila.map(valor => {
                const texto = String(valor ?? '');
                return `"${texto.replace(/"/g, '""')}"`;
            }).join(',')).join('\r\n');
            const archivo = new Blob([contenidoCsv], { type: 'text/csv;charset=utf-8;' });
            const url = URL.createObjectURL(archivo);
            const enlace = document.createElement('a');
            enlace.href = url;
            enlace.download = `productos_${new Date().toISOString().slice(0, 10)}.csv`;
            document.body.appendChild(enlace);
            enlace.click();
            enlace.remove();
            setTimeout(() => URL.revokeObjectURL(url), 0);
            this.mostrarModalExportacion = false;
        },
        async cargarProductos() {
            try {
                const res = await axios.get(
                    `${window.location.origin}/api/productos?per_page=9999`,
                    { headers: { Authorization: `Bearer ${this.token}` } }
                );
                this.productos = res.data.productos || [];
            } catch (err) {
                console.error(err);
            } finally {
                this.loading = false;
            }
        },
        async cargarSubcategorias() {
            try {
                const res = await axios.get(
                    `${window.location.origin}/api/productos/subcategorias`,
                    { headers: { Authorization: `Bearer ${this.token}` } }
                );
                this.subcategorias = [...res.data].sort((a, b) =>
                    a.nombre.trim().localeCompare(b.nombre.trim(), 'es', { sensitivity: 'base' })
                );
            } catch (err) {
                console.error(err);
            }
        },
        async cargarSucursales() {
            try {
                const apiUrl = window.location.origin;
                const res = await axios.get(
                    `${apiUrl}/api/admin/sucursales-publico`,
                    { headers: { Authorization: `Bearer ${this.token}` } }
                );
                this.sucursales = Array.isArray(res.data) ? res.data.filter(s => s && s.nombre) : [];
                console.log('ProductosView - Sucursales cargadas:', this.sucursales);
            } catch (err) {
                console.error('ProductosView - Error cargando sucursales:', err);
                this.sucursales = [];
            }
        },
        async guardarProducto() {
            try {
                this.error = '';
                const datos = { ...this.nuevoProducto };
                if (this.$root.userRole !== 'admin') delete datos.costo_compra;
                if (this.editandoProductoId) {
                    // Actualizar producto existente
                    await axios.put(
                        `${window.location.origin}/api/productos/${this.editandoProductoId}`,
                        datos,
                        { headers: { Authorization: `Bearer ${this.token}` } }
                    );
                } else {
                    // Crear nuevo producto
                    await axios.post(
                        `${window.location.origin}/api/productos`,
                        datos,
                        { headers: { Authorization: `Bearer ${this.token}` } }
                    );
                }
                this.cancelarEdicion();
                await this.cargarProductos();
            } catch (err) {
                this.error = 'Error: ' + (err.response?.data?.error || err.message);
            }
        },
        editarProducto(producto) {
            this.editandoProductoId = producto.id;
            this.nuevoProducto = {
                codigo: producto.codigo,
                nombre: producto.nombre,
                precio: producto.precio,
                costo_compra: producto.costo_compra ?? '',
                impuesto: producto.impuesto || 0,
                codigo_barras: producto.codigo_barras || '',
                subcategoria_id: producto.subcategoria_id || '',
                descripcion: producto.descripcion || ''
            };
            this.mostrarFormulario = true;
            this.error = '';
        },
        cancelarEdicion() {
            this.mostrarFormulario = false;
            this.editandoProductoId = null;
            this.nuevoProducto = { codigo: '', nombre: '', precio: 0, costo_compra: '', impuesto: 0, codigo_barras: '', subcategoria_id: '', descripcion: '' };
            this.error = '';
        },
        manejarCargaArchivo(evento) {
            this.archivoSeleccionado = evento.target.files[0];
            this.mensajeImportacion = '';
            
            if (this.archivoSeleccionado) {
                const nombreArchivo = this.archivoSeleccionado.name.toLowerCase();
                const esCSV = nombreArchivo.endsWith('.csv');
                
                if (!esCSV) {
                    this.mensajeImportacion = `❌ Error: El archivo debe ser CSV (.csv). Recibido: ${this.archivoSeleccionado.name}`;
                    this.tipoMensajeImportacion = 'danger';
                    this.archivoSeleccionado = null;
                    return;
                }
                // Sucursal se detecta automáticamente del CSV (nombres de columnas)
                this.mensajeImportacion = 'ℹ️ Las sucursales se detectarán del archivo CSV';
                this.tipoMensajeImportacion = 'info';
            }
        },
        extraerSucursalDelArchivo(nombreArchivo) {
            /**
             * Extrae el nombre de la sucursal del nombre del archivo
             * Formatos soportados:
             * - productos_Sucursal_Centro.csv → Sucursal Centro
             * - productos_Sucursal Centro.csv → Sucursal Centro
             * - Sucursal_Centro_productos.csv → Sucursal Centro
             * - Centro_productos.csv → Centro
             */
            
            // Remover extensión
            let nombre = nombreArchivo.replace(/\.(csv|xlsx)$/i, '');
            
            // Intentar extraer la sucursal
            let sucursalNombre = null;
            
            // Patrón 1: "productos_XXX" o "productos-XXX"
            let match = nombre.match(/(?:productos|importar)[_\-](.+)/i);
            if (match) {
                sucursalNombre = match[1];
            }
            // Patrón 2: "XXX_productos" o "XXX-productos"
            if (!sucursalNombre) {
                match = nombre.match(/(.+?)[_\-](?:productos|importar)/i);
                if (match) {
                    sucursalNombre = match[1];
                }
            }
            // Patrón 3: Si no hay patrón, usar todo el nombre
            if (!sucursalNombre) {
                sucursalNombre = nombre;
            }
            
            // Normalizar: reemplazar guiones y guiones bajos por espacios
            sucursalNombre = sucursalNombre.replace(/[_\-]+/g, ' ').trim();
            
            // Capitalizar cada palabra
            sucursalNombre = sucursalNombre
                .split(' ')
                .map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
                .join(' ');
            
            console.log('Nombre extraído del archivo:', sucursalNombre);
            
            // Buscar la sucursal por nombre
            const sucursal = this.sucursales.find(s => 
                s.nombre.toLowerCase() === sucursalNombre.toLowerCase()
            );
            
            if (sucursal) {
                this.sucursalImportacion = sucursal.id;
                console.log('Sucursal encontrada:', sucursal.nombre, 'ID:', sucursal.id);
            } else {
                console.warn('Sucursal no encontrada para:', sucursalNombre);
                this.mensajeImportacion = `⚠️ No se encontró sucursal "${sucursalNombre}". Por favor, selecciona una manualmente.`;
                this.tipoMensajeImportacion = 'warning';
                this.sucursalImportacion = '';
            }
        },
        async procesarImportacion() {
            if (!this.archivoSeleccionado || !this.sucursalImportacion) {
                alert('Selecciona archivo y sucursal');
                return;
            }

            this.importandoProductos = true;
            this.mensajeImportacion = '';
            
            try {
                const reader = new FileReader();
                reader.onload = async (e) => {
                    try {
                        const csv = e.target.result;
                        const lineas = leerCSVProductos(csv);
                        const encabezados = lineas[0];
                        
                        // Encontrar índices de columnas - Soportar múltiples nombres
                        const idxCodigo = encabezados.findIndex(h => 
                            h.toLowerCase() === 'codigo' || 
                            h.toLowerCase() === 'ref' || 
                            h.toLowerCase() === 'sku'
                        );
                        const idxNombre = encabezados.findIndex(h => 
                            h.toLowerCase() === 'nombre' || 
                            h.toLowerCase() === 'producto'
                        );
                        const idxCategoria = encabezados.findIndex(h => 
                            h.toLowerCase() === 'categoria' || 
                            h.toLowerCase() === 'categoría'
                        );
                        const idxSubcategoria = encabezados.findIndex(h => 
                            h.toLowerCase() === 'subcategoria' || 
                            h.toLowerCase() === 'subcategoría'
                        );
                        
                        // Buscar columna de precio
                        const idxPrecio = encabezados.findIndex(h => 
                            h.toLowerCase() === 'precio' || 
                            h.toLowerCase().includes('precio')
                        );
                        
                        // Buscar columna de stock estándar
                        const idxStock = encabezados.findIndex(h => 
                            h.toLowerCase() === 'stock' || 
                            h.toLowerCase() === 'cantidad' || 
                            h.toLowerCase().includes('inventario')
                        );
                        
                        // DETECTAR DINÁMICAMENTE columnas de sucursales
                        const sucursalesMap = {}; // {nombreSucursal: id}
                        this.sucursales.forEach(s => {
                            sucursalesMap[s.nombre.toLowerCase().trim()] = s.id;
                        });
                        
                        // Encontrar columnas que coincidan con sucursales
                        const columnsSucursales = [];
                        encabezados.forEach((header, idx) => {
                            const headerLower = header.toLowerCase().trim();
                            // Búsqueda exacta y parcial
                            for (const [nombreSuc, idSuc] of Object.entries(sucursalesMap)) {
                                if (headerLower === nombreSuc || headerLower.includes(nombreSuc)) {
                                    console.log(`[DEBUG] Detectada sucursal: "${header}" (idx=${idx}) → ID=${idSuc}`);
                                    columnsSucursales.push({
                                        index: idx,
                                        nombre: header,
                                        sucursal_id: idSuc
                                    });
                                    break;
                                }
                            }
                        });
                        
                        console.log(`[DEBUG] Columnas de sucursales detectadas: ${columnsSucursales.length}`, columnsSucursales);
                        
                        const productosProcesados = [];
                        const errores = [];
                        
                        // Validar que encontró las columnas mínimas
                        if (idxCodigo === -1 || idxNombre === -1) {
                            this.mensajeImportacion = `❌ Error: No se encontraron las columnas necesarias. Se requiere al menos "Codigo" y "Nombre"`;
                            this.tipoMensajeImportacion = 'danger';
                            this.importandoProductos = false;
                            return;
                        }
                        
                        for (let i = 1; i < lineas.length; i++) {
                            const valores = lineas[i];
                            
                            const codigo = valores[idxCodigo]?.trim();
                            const nombre = valores[idxNombre]?.trim();
                            const categoria = idxCategoria !== -1 ? (valores[idxCategoria]?.trim() || '') : '';
                            const subcategoria = idxSubcategoria !== -1 ? (valores[idxSubcategoria]?.trim() || '') : '';
                            const precio = idxPrecio !== -1 ? (parseFloat(valores[idxPrecio]) || 0) : 0;
                            
                            if (codigo && nombre) {
                                // SI hay columnas de sucursales dinámicas, usarlas
                                if (columnsSucursales.length > 0) {
                                    for (const sucCol of columnsSucursales) {
                                        const stock = parseInt(valores[sucCol.index]) || 0;
                                        if (stock > 0 || stock === 0) { // Incluir aunque sea 0
                                            productosProcesados.push({
                                                codigo,
                                                nombre,
                                                categoria,
                                                subcategoria,
                                                precio,
                                                stock,
                                                sucursal_id: sucCol.sucursal_id
                                            });
                                        }
                                    }
                                } else {
                                    // Si NO hay columnas de sucursales, usar sucursal seleccionada + columna stock
                                    const stock = idxStock !== -1 ? (parseInt(valores[idxStock]) || 0) : 0;
                                    productosProcesados.push({
                                        codigo,
                                        nombre,
                                        categoria,
                                        subcategoria,
                                        precio,
                                        stock,
                                        sucursal_id: this.sucursalImportacion
                                    });
                                }
                            }
                        }
                        
                        if (productosProcesados.length === 0) {
                            this.mensajeImportacion = `❌ Error: No se encontraron productos en el archivo. Verifica que tenga datos después del encabezado.`;
                            this.tipoMensajeImportacion = 'danger';
                            this.importandoProductos = false;
                            return;
                        }
                        
                        // Enviar productos procesados al servidor
                        const response = await axios.post(
                            `${window.location.origin}/api/productos/importar`,
                            { productos: productosProcesados },
                            { headers: { Authorization: `Bearer ${this.token}` } }
                        );
                        
                        if (response.data.errores && response.data.errores.length > 0) {
                            const detalles = response.data.errores.slice(0, 3).join('\n');
                            this.mensajeImportacion = `⚠️ ${response.data.importados} de ${response.data.total} importados.\n\nErrores:\n${detalles}`;
                            this.tipoMensajeImportacion = 'warning';
                        } else {
                            this.mensajeImportacion = `✓ ${response.data.importados} productos importados exitosamente`;
                            this.tipoMensajeImportacion = 'success';
                        }
                        this.archivoSeleccionado = null;
                        await this.cargarProductos();
                    } catch (err) {
                        console.error('Error en importación:', err);
                        const errorMsg = err.response?.data?.error || err.message || 'Error desconocido';
                        this.mensajeImportacion = `❌ Error: ${errorMsg}\n\nDetalles: ${JSON.stringify(err.response?.data || {})}`;
                        this.tipoMensajeImportacion = 'danger';
                    } finally {
                        this.importandoProductos = false;
                    }
                };
                reader.readAsText(this.archivoSeleccionado);
            } catch (err) {
                this.mensajeImportacion = 'Error: ' + err.message;
                this.tipoMensajeImportacion = 'danger';
                this.importandoProductos = false;
            }
        },
        async eliminarProducto(id) {
            if (!confirm('¿Eliminar producto?')) return;
            try {
                await axios.delete(
                    `${window.location.origin}/api/productos/${id}`,
                    { headers: { Authorization: `Bearer ${this.token}` } }
                );
                await this.cargarProductos();
            } catch (err) {
                alert('Error: ' + err.response?.data?.error);
            }
        },
        async cargarCategorias() {
            try {
                const res = await axios.get(
                    `${window.location.origin}/api/productos/categorias`,
                    { headers: { Authorization: `Bearer ${this.token}` } }
                );
                this.categorias = res.data || [];
            } catch (err) {
                console.error('Error cargando categorías:', err);
            }
        },
        aplicarFiltros() {
            this.filtrosAplicados.busqueda = this.busquedaProducto;
            this.filtrosAplicados.categoria = this.categoriaSeleccionada;
            this.filtrosAplicados.subcategoria = this.subcategoriaSeleccionada;
        },
        limpiarFiltros() {
            this.busquedaProducto = '';
            this.categoriaSeleccionada = '';
            this.subcategoriaSeleccionada = '';
            this.filtrosAplicados = { busqueda: '', categoria: '', subcategoria: '' };
        },
        obtenerCategoria(producto) {
            if (!producto.categoria_id) return '-';
            const categoria = this.categorias.find(c => c.id === producto.categoria_id);
            return categoria ? categoria.nombre : '-';
        },
        obtenerSubcategoria(producto) {
            if (!producto.subcategoria_id) return '-';
            const subcategoria = this.subcategorias.find(s => s.id === producto.subcategoria_id);
            return subcategoria ? subcategoria.nombre : '-';
        },
        abrirModalPrecio(producto) {
            this.productoParaPrecio = producto;
            this.precioIngresado = producto.precio || 0;
            this.mostrarModalPrecio = true;
        },
        async guardarPrecio() {
            if (!this.productoParaPrecio) return;
            
            try {
                await axios.put(
                    `${window.location.origin}/api/productos/${this.productoParaPrecio.id}`,
                    { precio: this.precioIngresado },
                    { headers: { Authorization: `Bearer ${this.token}` } }
                );
                this.mostrarModalPrecio = false;
                await this.cargarProductos();
            } catch (err) {
                alert('Error al guardar precio: ' + (err.response?.data?.error || err.message));
            }
        },
        cerrarModalPrecio() {
            this.mostrarModalPrecio = false;
            this.productoParaPrecio = null;
            this.precioIngresado = 0;
        }
    },
    mounted() {
        if (this.token) {
            this.cargarProductos();
            this.cargarSubcategorias();
            this.cargarCategorias();
            this.cargarSucursales();
        }
    },
    watch: {
        token(newToken) {
            if (newToken) {
                this.cargarProductos();
                this.cargarSubcategorias();
                this.cargarCategorias();
                this.cargarSucursales();
            }
        },
        categoriaSeleccionada() {
            // Cuando cambia la categoría, resetear subcategoría pero no filtrar automáticamente
            this.subcategoriaSeleccionada = '';
        }
    }
};

// ============= COMPONENTE: INVENTARIO (Admin) =============
const InventarioView = {
    props: ['apiUrl', 'token', 'userRole'],
    template: `
        <div>
            <div class="card">
                <div class="card-header">
                    <h3>Gestión de Inventario</h3>
                    <div style="display: flex; gap: 0.5rem;">
                        <button v-if="$root.puede('inventario', 'entradas')" @click="mostrarEntrada = !mostrarEntrada; mensajeEntrada = ''" class="btn btn-primary">
                            {{ mostrarEntrada ? '← Ocultar' : '+ Registrar Entrada' }}
                        </button>
                        <button v-if="$root.puede('inventario', 'ver_stock') && $root.puede('inventario', 'exportar')" @click="exportarInventario" class="btn btn-success">
                            📥 Exportar Inventario
                        </button>
                    </div>
                </div>

                <!-- Formulario de entrada -->
                <div v-if="mostrarEntrada" style="background-color: var(--gray-50); padding: 1.5rem; border-radius: 0.375rem; margin-bottom: 1.5rem;">
                    <h4 style="margin-bottom: 1rem;">Registrar Entrada de Inventario</h4>
                    <div class="grid grid-3">
                        <div class="form-group">
                            <label for="entrada-sucursal">Sucursal</label>
                            <select v-model="entrada.sucursal_id" id="entrada-sucursal" name="entrada_sucursal" :disabled="userRole !== 'admin'" required>
                                <option v-if="userRole === 'admin'" value="">Selecciona sucursal</option>
                                <option v-for="suc in sucursales" :key="suc.id" :value="suc.id">
                                    {{ suc.nombre }}
                                </option>
                            </select>
                        </div>
                        <div class="form-group">
                            <label for="buscar-producto">Producto</label>
                            <div style="position: relative;">
                                <input 
                                    :value="entrada.producto_id ? '✓ ' + obtenerNombreProducto(entrada.producto_id) : busquedaProductoEntrada"
                                    @input="manejarBusquedaProducto"
                                    @focus="entrada.producto_id = ''"
                                    id="buscar-producto"
                                    name="buscar_producto"
                                    type="text"
                                    placeholder="Busca producto..."
                                    style="width: 100%; padding: 0.5rem;"
                                >
                                <!-- Dropdown de búsqueda -->
                                <div v-if="productosEncontrados.length > 0 && busquedaProductoEntrada" style="background: white; border: 1px solid var(--gray-300); border-radius: 0.375rem; width: 100%; margin-top: 0.5rem;">
                                    <p role="status" style="padding: 0.75rem; margin: 0; background: var(--gray-50); font-weight: 600;">{{ productosEncontrados.length }} productos encontrados</p>
                                    <div 
                                        v-for="prod in productosEncontrados" 
                                        :key="prod.id"
                                        @click="seleccionarProducto(prod)"
                                        style="padding: 0.5rem; cursor: pointer; border-bottom: 1px solid var(--gray-200);"
                                    >
                                        {{ prod.nombre }} ({{ prod.codigo }})
                                    </div>
                                </div>
                            </div>
                        </div>
                        <div class="form-group">
                            <label for="entrada-cantidad">Cantidad</label>
                            <input v-model.number="entrada.cantidad" id="entrada-cantidad" name="entrada_cantidad" type="number" min="1" required>
                        </div>
                    </div>
                    <div v-if="$root.puede('inventario', 'ajustar')" class="form-group">
                        <label for="entrada-cantidad-minima">Cantidad Mínima (default: 5)</label>
                        <input v-model.number="entrada.cantidad_minima" id="entrada-cantidad-minima" type="number" name="entrada_cantidad_minima" min="1" placeholder="5" />
                    </div>
                    <div class="form-group">
                        <label for="entrada-observaciones">Observaciones</label>
                        <textarea v-model="entrada.observaciones" id="entrada-observaciones" name="entrada_observaciones" rows="2"></textarea>
                    </div>
                    <div class="btn-group">
                        <button v-if="$root.puede('inventario', 'entradas') || $root.puede('inventario', 'ajustar')" @click="registrarEntrada" class="btn btn-success">{{ entrada.stock_id ? 'Actualizar Stock' : 'Registrar Entrada' }}</button>
                        <button @click="cancelarEdicion" class="btn btn-secondary">Cancelar</button>
                    </div>
                </div>

                <div v-if="mensajeEntrada" :class="['alert', 'alert-' + tipoMensajeEntrada]">
                    {{ mensajeEntrada }}
                </div>

                <template v-if="$root.puede('inventario', 'ver_stock')">
                <!-- Tabla de stock por sucursal -->
                <h4 style="margin-bottom: 1rem; margin-top: 2rem;">Stock Actual por Sucursal</h4>
                
                <!-- Sucursal (primera) -->
                <div style="margin-bottom: 1.5rem;">
                    <div class="form-group" style="max-width: 400px;">
                        <label for="sucursal-selector">Selecciona Sucursal</label>
                        <select v-model="sucursalSeleccionada" id="sucursal-selector" name="sucursal_selector">
                            <option value="">Todas</option>
                            <option v-for="suc in sucursales" :key="suc.id" :value="suc.id">
                                {{ suc.nombre }}
                            </option>
                        </select>
                    </div>
                </div>
                
                <!-- Filtros de búsqueda y categorías -->
                <div style="display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 1rem; margin-bottom: 1rem;">
                    <div class="form-group">
                        <label for="busqueda-productos">Buscar Producto</label>
                        <input 
                            v-model="busquedaProductos" 
                            id="busqueda-productos"
                            name="busqueda_productos"
                            type="text" 
                            placeholder="Nombre o código..."
                        >
                    </div>
                    <div class="form-group">
                        <label for="categoria-selector">Categoría</label>
                        <select v-model="categoriaSeleccionada" id="categoria-selector" name="categoria_selector">
                            <option value="">Todas</option>
                            <option v-for="cat in categorias" :key="cat.id" :value="cat.id">
                                {{ cat.nombre }}
                            </option>
                        </select>
                    </div>
                    <div class="form-group">
                        <label for="subcategoria-selector">Subcategoría</label>
                        <select v-model="subcategoriaSeleccionada" id="subcategoria-selector" name="subcategoria_selector">
                            <option value="">Todas</option>
                            <option v-for="subcat in subcategoriasFiltradasPorCategoria" :key="subcat.id" :value="subcat.id">
                                {{ subcat.nombre }}
                            </option>
                        </select>
                    </div>
                    <div class="form-group">
                        <label for="estado-selector">Estado de Stock</label>
                        <select v-model="estadoSeleccionado" id="estado-selector" name="estado_selector">
                            <option value="">Todos</option>
                            <option value="ok">✓ OK</option>
                            <option value="bajo">⚠ Bajo Stock</option>
                            <option value="sin">❌ Sin Stock</option>
                        </select>
                    </div>
                </div>
                
                <!-- Botones de filtrar y limpiar -->
                <div style="display: flex; gap: 0.5rem; margin-bottom: 1.5rem;">
                    <button @click="aplicarFiltros" class="btn btn-primary" style="padding: 0.625rem 1.25rem;">
                        🔍 Buscar/Filtrar
                    </button>
                    <button @click="limpiarFiltros" class="btn" style="padding: 0.625rem 1.25rem;">
                        ✕ Limpiar Filtros
                    </button>
                </div>
                
                <!-- Items por página -->
                <div style="margin-bottom: 1.5rem;">
                    <div class="form-group" style="max-width: 200px;">
                        <label for="items-por-pagina">Items por página</label>
                        <select v-model.number="itemsPorPagina" id="items-por-pagina" name="items_por_pagina" @change="paginaActual = 1">
                            <option :value="10">10</option>
                            <option :value="20">20</option>
                            <option :value="30">30</option>
                            <option :value="50">50</option>
                            <option :value="100">100</option>
                        </select>
                    </div>
                </div>

                <div v-if="cargandoStock" style="text-align: center; padding: 2rem;">
                    <span class="spinner"></span>
                </div>
                <div v-else-if="stocks.length === 0" style="padding: 2rem; text-align: center; color: var(--gray-600);">
                    No hay productos en stock
                </div>
                <div v-else-if="stocksFiltrados.length === 0" style="padding: 2rem; text-align: center; color: var(--gray-600);">
                    No se encontraron productos con los filtros seleccionados
                </div>
                <div v-else>
                    <div style="overflow-x: auto; margin-bottom: 1rem;">
                        <table>
                            <thead>
                                <tr>
                                    <th>Código</th>
                                    <th>Producto</th>
                                    <th>Categoría</th>
                                    <th>Subcategoría</th>
                                    <th>Cantidad</th>
                                    <th>Mínimo</th>
                                    <th>Estado</th>
                                    <th>Precio</th>
                                    <th>Acciones</th>
                                </tr>
                            </thead>
                            <tbody>
                                <tr v-for="stock in stocksPaginadosFiltrados" :key="stock.id">
                                <td>{{ stock.producto_codigo }}</td>
                                <td>{{ stock.producto_nombre }}</td>
                                <td>{{ obtenerCategoria(stock.producto_id) }}</td>
                                <td>{{ obtenerSubcategoria(stock.producto_id) }}</td>
                                <td style="font-weight: 600;">{{ stock.cantidad }}</td>
                                <td>{{ stock.cantidad_minima }}</td>
                                <td>
                                    <span v-if="obtenerEstadoStock(stock) === 'sin'" style="color: var(--danger); font-weight: 600;">
                                        ❌ Sin Stock
                                    </span>
                                    <span v-else-if="obtenerEstadoStock(stock) === 'bajo'" style="color: var(--danger); font-weight: 600;">
                                        ⚠ Bajo Stock
                                    </span>
                                    <span v-else style="color: var(--success);">✓ OK</span>
                                </td>
                                <td>\${{ stock.precio }}</td>
                                <td>
                                    <div class="btn-group">
                                        <button v-if="$root.puede('inventario', 'ajustar')" @click="editarStock(stock)" class="btn btn-primary btn-sm">✏️ Editar</button>
                                        <button v-if="$root.puede('inventario', 'eliminar')" @click="eliminarStock(stock.id)" class="btn btn-danger btn-sm">🗑️ Eliminar</button>
                                    </div>
                                </td>
                            </tr>
                        </tbody>
                    </table>
                    </div>
                    
                    <!-- Información de paginación y controles -->
                    <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 1rem; padding: 1rem; background-color: var(--gray-50); border-radius: 0.375rem;">
                        <div style="color: var(--gray-600); font-size: 0.875rem;">
                            Mostrando {{ rangoMostradoFiltrado.inicio }}-{{ rangoMostradoFiltrado.fin }} de {{ rangoMostradoFiltrado.total }} resultados
                        </div>
                        <div style="display: flex; gap: 0.5rem; align-items: center; flex-wrap: wrap;">
                            <button @click="paginaActual = 1" :disabled="paginaActual === 1" class="btn btn-sm" style="padding: 0.5rem 0.75rem;" title="Primera página">
                                «
                            </button>
                            <button @click="paginaActual--" :disabled="paginaActual === 1" class="btn btn-sm" style="padding: 0.5rem 0.75rem;">
                                ‹ Anterior
                            </button>
                            <div style="display: flex; gap: 0.25rem;">
                                <button 
                                    v-for="n in paginasAMostrar" 
                                    :key="n"
                                    @click="paginaActual = n"
                                    :class="['btn', 'btn-sm', paginaActual === n ? 'btn-primary' : '']"
                                    style="padding: 0.5rem 0.75rem; min-width: 35px;"
                                >
                                    {{ n }}
                                </button>
                            </div>
                            <button @click="paginaActual++" :disabled="paginaActual === totalPaginasFiltradas" class="btn btn-sm" style="padding: 0.5rem 0.75rem;">
                                Siguiente ›
                            </button>
                            <button @click="paginaActual = totalPaginasFiltradas" :disabled="paginaActual === totalPaginasFiltradas" class="btn btn-sm" style="padding: 0.5rem 0.75rem;" title="Última página">
                                »
                            </button>
                        </div>
                        <div style="color: var(--gray-600); font-size: 0.875rem;">
                            Página {{ paginaActual }} de {{ totalPaginasFiltradas }}
                        </div>
                    </div>
                </div>
                </template>
            </div>
        </div>
    `,
    data() {
        return {
            sucursales: [],
            stocks: [],
            productos: [],
            categorias: [],
            subcategorias: [],
            filtrosAplicados: {
                busqueda: '',
                categoria: '',
                subcategoria: '',
                estado: ''
            },
            mostrarEntrada: false,
            sucursalSeleccionada: '',
            cargandoStock: false,
            busquedaProductos: '',
            categoriaSeleccionada: '',
            subcategoriaSeleccionada: '',
            estadoSeleccionado: '',
            entrada: {
                sucursal_id: '',
                producto_id: '',
                cantidad: 1,
                cantidad_minima: null,
                observaciones: '',
                stock_id: null
            },
            busquedaProductoEntrada: '',
            mensajeEntrada: '',
            tipoMensajeEntrada: 'success',
            itemsPorPagina: 10,
            paginaActual: 1
        };
    },
    computed: {
        productosEncontrados() {
            if (!this.busquedaProductoEntrada) return [];
            return this.productos.filter(p => 
                String(p.nombre || '').toLowerCase().includes(this.busquedaProductoEntrada.toLowerCase()) ||
                String(p.codigo || '').toLowerCase().includes(this.busquedaProductoEntrada.toLowerCase())
            );
        },
        totalPaginas() {
            return Math.ceil(this.stocks.length / this.itemsPorPagina);
        },
        stocksPaginados() {
            const inicio = (this.paginaActual - 1) * this.itemsPorPagina;
            const fin = inicio + this.itemsPorPagina;
            return this.stocks.slice(inicio, fin);
        },
        rangoMostrado() {
            const inicio = (this.paginaActual - 1) * this.itemsPorPagina + 1;
            const fin = Math.min(this.paginaActual * this.itemsPorPagina, this.stocks.length);
            return { inicio, fin, total: this.stocks.length };
        },
        paginasAMostrar() {
            const total = this.totalPaginas;
            const actual = this.paginaActual;
            const rango = 5;
            
            let inicio, fin;
            
            // Si hay 5 o menos páginas, mostrar todas
            if (total <= rango) {
                inicio = 1;
                fin = total;
            }
            // Si estamos en las primeras 3 páginas
            else if (actual <= 3) {
                inicio = 1;
                fin = rango;
            }
            // Si estamos en las últimas 3 páginas
            else if (actual > total - 3) {
                inicio = total - rango + 1;
                fin = total;
            }
            // En el medio: mostrar 2 antes y 2 después de la actual
            else {
                inicio = actual - 2;
                fin = actual + 2;
            }
            
            const paginas = [];
            for (let i = inicio; i <= fin; i++) {
                paginas.push(i);
            }
            return paginas;
        },
        subcategoriasFiltradasPorCategoria() {
            if (!this.categoriaSeleccionada) return this.subcategorias;
            return this.subcategorias.filter(sub => sub.categoria_id === this.categoriaSeleccionada);
        },
        stocksFiltrados() {
            return this.stocks.filter(stock => {
                // Usar filtrosAplicados en lugar de valores en tiempo real
                const coincideBusqueda = !this.filtrosAplicados.busqueda || 
                    stock.producto_nombre.toLowerCase().includes(this.filtrosAplicados.busqueda.toLowerCase()) ||
                    stock.producto_codigo.toLowerCase().includes(this.filtrosAplicados.busqueda.toLowerCase());
                
                const coincideCategoria = !this.filtrosAplicados.categoria || 
                    (this.productos.find(p => p.id === stock.producto_id)?.categoria_id === this.filtrosAplicados.categoria);
                
                const coincideSubcategoria = !this.filtrosAplicados.subcategoria || 
                    (this.productos.find(p => p.id === stock.producto_id)?.subcategoria_id === this.filtrosAplicados.subcategoria);
                
                const coincideEstado = !this.filtrosAplicados.estado || 
                    this.obtenerEstadoStock(stock) === this.filtrosAplicados.estado;
                
                return coincideBusqueda && coincideCategoria && coincideSubcategoria && coincideEstado;
            });
        },
        totalPaginasFiltradas() {
            return Math.ceil(this.stocksFiltrados.length / this.itemsPorPagina);
        },
        stocksPaginadosFiltrados() {
            const inicio = (this.paginaActual - 1) * this.itemsPorPagina;
            const fin = inicio + this.itemsPorPagina;
            return this.stocksFiltrados.slice(inicio, fin);
        },
        rangoMostradoFiltrado() {
            const inicio = (this.paginaActual - 1) * this.itemsPorPagina + 1;
            const fin = Math.min(this.paginaActual * this.itemsPorPagina, this.stocksFiltrados.length);
            return { inicio, fin, total: this.stocksFiltrados.length };
        }
    },
    methods: {
        async cargarSucursales() {
            try {
                const tokenStr = String(this.token);
                const apiUrl = window.location.origin;
                const url = `${apiUrl}/api/admin/sucursales-publico`;
                console.log('[INVENTARIO] Token:', tokenStr.substring(0, 20) + '...');
                console.log('[INVENTARIO] URL:', url);
                
                const res = await axios.get(url, {
                    headers: { Authorization: `Bearer ${tokenStr}` }
                });
                console.log('[INVENTARIO] Respuesta bruta:', res.data);
                console.log('[INVENTARIO] Status:', res.status);
                this.sucursales = Array.isArray(res.data) ? res.data.filter(s => s && s.nombre) : [];
                console.log('[INVENTARIO] Sucursales después del filtro:', this.sucursales);
                if (this.sucursales.length > 0) {
                    const preferida = this.userRole === 'admin' ? this.$root.userSucursal : this.$root.sucursalPrincipal;
                    const activa = this.sucursales.find(s => s.id === preferida) || (this.userRole === 'admin' ? this.sucursales[0] : null);
                    if (!activa) return;
                    this.entrada.sucursal_id = activa.id;
                    this.sucursalSeleccionada = activa.id;
                }
            } catch (err) {
                console.error('[INVENTARIO] Error - Status:', err.response?.status);
                console.error('[INVENTARIO] URL solicitada:', err.config?.url);
                this.sucursales = [];
            }
        },
        async cargarStock() {
            if (!this.$root.puede('inventario', 'ver_stock')) { this.stocks = []; return; }
            const solicitud = this.solicitudStock = (this.solicitudStock || 0) + 1;
            this.cargandoStock = true;
            try {
                const ids = this.sucursalSeleccionada ? [this.sucursalSeleccionada] : this.sucursales.map(s => s.id);
                const respuestas = await Promise.all(ids.map(id => axios.get(
                    `${window.location.origin}/api/inventario/stock/${id}?per_page=9999`,
                    { headers: { Authorization: `Bearer ${this.token}` } }
                )));
                if (solicitud !== this.solicitudStock) return;
                this.stocks = respuestas.flatMap(res => res.data.stocks || []);
                this.paginaActual = 1;
            } catch (err) {
                if (solicitud !== this.solicitudStock) return;
                this.stocks = [];
                this.mensajeEntrada = 'No se pudo cargar el inventario: ' + (err.response?.data?.error || err.message);
                this.tipoMensajeEntrada = 'danger';
            } finally {
                if (solicitud === this.solicitudStock) this.cargandoStock = false;
            }
        },
        async cargarProductos() {
            try {
                const productos = [];
                let pagina = 1;
                let paginas = 1;
                do {
                    const res = await axios.get(
                        `${window.location.origin}/api/productos?per_page=1000&page=${pagina}`,
                        { headers: { Authorization: `Bearer ${this.token}` } }
                    );
                    productos.push(...(res.data.productos || []));
                    paginas = res.data.pages || 1;
                    pagina += 1;
                } while (pagina <= paginas);
                this.productos = productos;
            } catch (err) {
                this.mensajeEntrada = 'No se pudo cargar el catálogo de productos: ' + (err.response?.data?.error || err.message);
                this.tipoMensajeEntrada = 'danger';
            }
        },
        async registrarEntrada() {
            if (!this.entrada.sucursal_id || !this.entrada.producto_id || this.entrada.cantidad <= 0) {
                this.mensajeEntrada = 'Completa todos los campos requeridos';
                this.tipoMensajeEntrada = 'danger';
                return;
            }

            try {
                // Si es edición de stock existente
                if (this.entrada.stock_id) {
                    const updateData = {};
                    if (this.entrada.cantidad) updateData.cantidad = this.entrada.cantidad;
                    if (this.entrada.cantidad_minima) updateData.cantidad_minima = this.entrada.cantidad_minima;
                    
                    const res = await axios.put(
                        `${window.location.origin}/api/inventario/stock/${this.entrada.stock_id}`,
                        updateData,
                        { headers: { Authorization: `Bearer ${this.token}` } }
                    );
                    
                    this.mensajeEntrada = `✓ Stock actualizado exitosamente`;
                } else {
                    // Si es nueva entrada
                    const postData = {
                        sucursal_id: this.userRole === 'admin' ? this.entrada.sucursal_id : this.$root.sucursalPrincipal,
                        producto_id: this.entrada.producto_id,
                        cantidad: this.entrada.cantidad,
                        observaciones: this.entrada.observaciones
                    };
                    if (this.entrada.cantidad_minima) postData.cantidad_minima = this.entrada.cantidad_minima;
                    
                    const res = await axios.post(
                        `${window.location.origin}/api/inventario/entrada`,
                        postData,
                        { headers: { Authorization: `Bearer ${this.token}` } }
                    );
                    
                    this.mensajeEntrada = this.$root.puede('inventario', 'ver_stock') ? `✓ Entrada registrada. Nuevo stock: ${res.data.nuevo_stock}` : '✓ Entrada registrada correctamente.';
                }
                
                this.tipoMensajeEntrada = 'success';
                this.mostrarEntrada = false;
                this.cancelarEdicion();
                await this.cargarStock();
            } catch (err) {
                this.mensajeEntrada = 'Error: ' + (err.response?.data?.error || err.message);
                this.tipoMensajeEntrada = 'danger';
            }
        },
        editarStock(stock) {
            this.entrada.stock_id = stock.id;
            this.entrada.sucursal_id = stock.sucursal_id;
            this.entrada.producto_id = stock.producto_id;
            this.entrada.cantidad = stock.cantidad;
            this.entrada.cantidad_minima = stock.cantidad_minima;
            this.entrada.observaciones = '';
            this.busquedaProductoEntrada = ''; // Limpiar búsqueda para no mostrar dropdown
            this.mostrarEntrada = true;
        },
        seleccionarProducto(producto) {
            // Establecer producto y cerrar dropdown
            this.entrada.producto_id = producto.id;
            this.busquedaProductoEntrada = ''; // Limpiar búsqueda para cerrar dropdown
        },
        manejarBusquedaProducto(evento) {
            // Limpiar producto seleccionado cuando el usuario empieza a escribir
            this.entrada.producto_id = '';
            this.busquedaProductoEntrada = evento.target.value;
        },
        obtenerNombreProducto(productoId) {
            // Buscar nombre del producto por ID
            const producto = this.productos.find(p => p.id === productoId);
            return producto ? producto.nombre : 'Producto desconocido';
        },
        obtenerCategoria(productoId) {
            const producto = this.productos.find(p => p.id === productoId);
            if (!producto) return '-';
            const categoria = this.categorias.find(c => c.id === producto.categoria_id);
            return categoria ? categoria.nombre : '-';
        },
        obtenerSubcategoria(productoId) {
            const producto = this.productos.find(p => p.id === productoId);
            if (!producto) return '-';
            const subcategoria = this.subcategorias.find(s => s.id === producto.subcategoria_id);
            return subcategoria ? subcategoria.nombre : '-';
        },
        obtenerEstadoStock(stock) {
            // Determinar el estado: OK, Bajo Stock, o Sin Stock
            if (stock.cantidad === 0) {
                return 'sin';
            } else if (stock.cantidad <= stock.cantidad_minima) {
                return 'bajo';
            } else {
                return 'ok';
            }
        },
        cancelarEdicion() {
            this.entrada = { sucursal_id: (this.userRole === 'admin' ? this.entrada.sucursal_id : this.$root.sucursalPrincipal) || '', producto_id: '', cantidad: 1, cantidad_minima: null, observaciones: '', stock_id: null };
            this.busquedaProductoEntrada = '';
            this.mostrarEntrada = false;
        },
        async eliminarStock(stockId) {
            if (!confirm('¿Eliminar este stock?')) return;
            try {
                await axios.delete(
                    `${window.location.origin}/api/inventario/${stockId}`,
                    { headers: { Authorization: `Bearer ${this.token}` } }
                );
                this.mensajeEntrada = '✓ Stock eliminado exitosamente';
                this.tipoMensajeEntrada = 'success';
                await this.cargarStock();
            } catch (err) {
                this.mensajeEntrada = 'Error: ' + (err.response?.data?.error || err.message);
                this.tipoMensajeEntrada = 'danger';
            }
        },
        async cargarCategorias() {
            try {
                const res = await axios.get(
                    `${window.location.origin}/api/productos/categorias`,
                    { headers: { Authorization: `Bearer ${this.token}` } }
                );
                this.categorias = res.data || [];
            } catch (err) {
                console.error('Error cargando categorías:', err);
            }
        },
        async cargarSubcategorias() {
            try {
                const res = await axios.get(
                    `${window.location.origin}/api/productos/subcategorias`,
                    { headers: { Authorization: `Bearer ${this.token}` } }
                );
                this.subcategorias = res.data || [];
            } catch (err) {
                console.error('Error cargando subcategorías:', err);
            }
        },
        aplicarFiltros() {
            this.filtrosAplicados.busqueda = this.busquedaProductos;
            this.filtrosAplicados.categoria = this.categoriaSeleccionada;
            this.filtrosAplicados.subcategoria = this.subcategoriaSeleccionada;
            this.filtrosAplicados.estado = this.estadoSeleccionado;
            this.paginaActual = 1;
        },
        limpiarFiltros() {
            this.busquedaProductos = '';
            this.categoriaSeleccionada = '';
            this.subcategoriaSeleccionada = '';
            this.estadoSeleccionado = '';
            this.filtrosAplicados = { busqueda: '', categoria: '', subcategoria: '', estado: '' };
            this.paginaActual = 1;
        },
        async exportarInventario() {
            try {
                const response = await axios.get(
                    `${window.location.origin}/api/inventario/exportar`,
                    { 
                        headers: { Authorization: `Bearer ${this.token}` },
                        responseType: 'blob'
                    }
                );
                
                // Crear blob y descargar
                const url = window.URL.createObjectURL(new Blob([response.data]));
                const link = document.createElement('a');
                link.href = url;
                link.setAttribute('download', `inventario_${new Date().toISOString().split('T')[0]}.csv`);
                document.body.appendChild(link);
                link.click();
                link.parentNode.removeChild(link);
                window.URL.revokeObjectURL(url);
            } catch (err) {
                alert('Error al exportar inventario: ' + (err.response?.data?.error || err.message));
            }
        }
    },
    mounted() {
        if (this.token) {
            this.cargarSucursales();
            this.cargarProductos();
            this.cargarCategorias();
            this.cargarSubcategorias();

        }
    },
    watch: {
        token(newToken) {
            if (newToken) {
                this.cargarSucursales();
                this.cargarProductos();
                this.cargarCategorias();
                this.cargarSubcategorias();
            }
        },
        sucursalSeleccionada() {
            this.cargarStock();
        },
        categoriaSeleccionada() {
            // Cuando cambia la categoría, resetear subcategoría pero no filtrar automáticamente
            this.subcategoriaSeleccionada = '';
        }
    }
};

// ============= COMPONENTE: REPORTES (Admin) =============
const ReportesView = {
    props: ['apiUrl', 'token', 'userRole', 'modo'],
    template: `
        <div>
            <div class="stats-grid">
                <div class="stat-card">
                    <h3>Ventas Hoy</h3>
                    <div class="value">\${{ ventasHoy }}</div>
                </div>
                <div class="stat-card">
                    <h3>Transacciones</h3>
                    <div class="value">{{ transaccionesHoy }}</div>
                </div>
                <div class="stat-card">
                    <h3>Promedio</h3>
                    <div class="value">\${{ promedioVenta }}</div>
                </div>
                <div class="stat-card">
                    <h3>Impuestos</h3>
                    <div class="value">\${{ impuestosHoy }}</div>
                </div>
            </div>

            <div class="grid" :class="{ 'grid-2': !modo }" style="gap: 2rem;">
                <div v-if="!modo || modo === 'diario'" class="card">
                    <div class="card-header">
                        <h3>Reporte Diario</h3>
                    </div>
                    <div class="form-group">
                        <label for="fecha-reporte">Fecha</label>
                        <input v-model="fechaReporte" id="fecha-reporte" name="fecha_reporte" type="date">
                    </div>
                    <div class="form-group">
                        <label for="sucursal-reporte-diario">Sucursal</label>
                        <select v-model="sucursalReporte" id="sucursal-reporte-diario" name="sucursal_reporte_diario" required>
                            <option value="">Selecciona una sucursal</option>
                            <option v-for="suc in sucursales" :key="suc.id" :value="suc.id">{{ suc.nombre }}</option>
                        </select>
                    </div>
                    <button @click="generarReporteDiario" class="btn btn-primary" style="width: 100%;">
                        Generar Reporte
                    </button>
                </div>

                <div v-if="!modo || modo === 'mensual'" class="card">
                    <div class="card-header">
                        <h3>Reporte Mensual</h3>
                    </div>
                    <div class="form-group">
                        <label for="mes-reporte">Mes</label>
                        <input v-model="mesReporte" id="mes-reporte" name="mes_reporte" type="month">
                    </div>
                    <div class="form-group">
                        <label for="sucursal-reporte-mensual">Sucursal</label>
                        <select v-model="sucursalReporte" id="sucursal-reporte-mensual" name="sucursal_reporte_mensual" required>
                            <option value="">Selecciona una sucursal</option>
                            <option v-for="suc in sucursales" :key="suc.id" :value="suc.id">{{ suc.nombre }}</option>
                        </select>
                    </div>
                    <button @click="generarReporteMensual" class="btn btn-primary" style="width: 100%;">
                        Generar Reporte
                    </button>
                </div>
            </div>

            <div v-if="reporteActual" class="card" style="margin-top: 2rem;">
                <div class="card-header">
                    <h3>Resultados del Reporte</h3>
                </div>
                
                <!-- Gráfica si es reporte mensual -->
                <div v-if="tipoReporteActual === 'mensual'" style="margin-bottom: 2rem;">
                    <div style="max-height: 400px; margin-bottom: 2rem;">
                        <canvas ref="chartMensual"></canvas>
                    </div>
                </div>

                <div style="overflow-x: auto;">
                    <table>
                        <thead>
                            <tr>
                                <th>Concepto</th>
                                <th>Valor</th>
                            </tr>
                        </thead>
                        <tbody>
                            <tr>
                                <td>Total de Ventas</td>
                                <td>\${{ reporteActual.total_ventas?.toFixed(2) }}</td>
                            </tr>
                            <tr>
                                <td>Total de Impuestos</td>
                                <td>\${{ reporteActual.total_impuestos?.toFixed(2) }}</td>
                            </tr>
                            <tr>
                                <td>Cantidad de Transacciones</td>
                                <td>{{ reporteActual.cantidad_transacciones }}</td>
                            </tr>
                            <tr>
                                <td>Promedio por Venta</td>
                                <td>\${{ reporteActual.promedio_venta?.toFixed(2) }}</td>
                            </tr>
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    `,
    data() {
        return {
            sucursales: [],
            ventasHoy: 0,
            transaccionesHoy: 0,
            promedioVenta: 0,
            impuestosHoy: 0,
            fechaReporte: new Date().toISOString().split('T')[0],
            mesReporte: new Date().toISOString().slice(0, 7),
            sucursalReporte: '',
            reporteActual: null,
            tipoReporteActual: null,
            chartMensualInstance: null
        };
    },
    methods: {
        async cargarSucursales() {
            try {
                const apiUrl = window.location.origin;
                const res = await axios.get(
                    `${apiUrl}/api/admin/sucursales-publico`,
                    { headers: { Authorization: `Bearer ${this.token}` } }
                );
                this.sucursales = Array.isArray(res.data) ? res.data.filter(s => s && s.nombre) : [];
            } catch (err) {
                console.error('Error cargando sucursales:', err);
                this.sucursales = [];
            }
        },
        async cargarVentasHoy() {
            try {
                const hoy = new Date().toISOString().split('T')[0];
                const res = await axios.get(
                    `${window.location.origin}/api/reportes/ventas-diarias`,
                    {
                        params: { fecha: hoy },
                        headers: { Authorization: `Bearer ${this.token}` }
                    }
                );
                this.ventasHoy = (res.data.total_ventas || 0).toFixed(2);
                this.transaccionesHoy = res.data.cantidad_transacciones || 0;
                this.promedioVenta = (res.data.promedio_venta || 0).toFixed(2);
                this.impuestosHoy = (res.data.total_impuestos || 0).toFixed(2);
            } catch (err) {
                console.error(err);
            }
        },
        async generarReporteDiario() {
            try {
                const res = await axios.get(
                    `${window.location.origin}/api/reportes/ventas-diarias`,
                    {
                        params: {
                            fecha: this.fechaReporte,
                            sucursal_id: this.sucursalReporte || undefined
                        },
                        headers: { Authorization: `Bearer ${this.token}` }
                    }
                );
                this.reporteActual = res.data;
            } catch (err) {
                alert('Error generando reporte');
            }
        },
        async generarReporteMensual() {
            try {
                const res = await axios.get(
                    `${window.location.origin}/api/reportes/ventas-mensuales`,
                    {
                        params: {
                            mes: this.mesReporte,
                            sucursal_id: this.sucursalReporte || undefined
                        },
                        headers: { Authorization: `Bearer ${this.token}` }
                    }
                );
                this.reporteActual = res.data;
                this.tipoReporteActual = 'mensual';
                // Generar gráfica después de obtener datos
                this.$nextTick(() => {
                    this.generarGraficaMensual();
                });
            } catch (err) {
                alert('Error generando reporte');
            }
        },
        generarGraficaMensual() {
            // Generar gráfica de tendencia de ventas por mes
            if (this.chartMensualInstance) this.chartMensualInstance.destroy();
            
            const meses = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 
                          'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
            const mesActual = new Date(this.mesReporte).getMonth();
            const añoActual = new Date(this.mesReporte).getFullYear();
            
            this.chartMensualInstance = new Chart(this.$refs.chartMensual, {
                type: 'bar',
                data: {
                    labels: [meses[mesActual]],
                    datasets: [
                        {
                            label: 'Total Ventas',
                            data: [this.reporteActual.total_ventas || 0],
                            backgroundColor: '#2563eb',
                            borderColor: '#1e40af',
                            borderWidth: 1
                        },
                        {
                            label: 'Impuestos',
                            data: [this.reporteActual.total_impuestos || 0],
                            backgroundColor: '#f59e0b',
                            borderColor: '#d97706',
                            borderWidth: 1
                        }
                    ]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: true,
                    plugins: {
                        legend: { display: true }
                    },
                    scales: {
                        y: {
                            beginAtZero: true,
                            ticks: {
                                callback: function(value) {
                                    return '$' + value.toLocaleString('es-AR');
                                }
                            }
                        }
                    }
                }
            });
        },
    },
    mounted() {
        this.cargarSucursales();
        this.cargarVentasHoy();
    },
    watch: {
        token(newToken) {
            this.cargarSucursales();
            this.cargarVentasHoy();
        }
    }
};

// ============= COMPONENTE: USUARIOS (Admin) =============
const UsuariosView = {
    components: { 'permisos-usuario': PermisosUsuario },
    props: ['apiUrl', 'token', 'userRole'],
    template: `
        <div>
            <permisos-usuario v-if="usuarioAccesos" :key="usuarioAccesos.id" :usuario="usuarioAccesos" :token="token" :sucursales="sucursales" @cerrar="usuarioAccesos = null" @guardado="usuarioAccesos = null; cargarUsuarios()"></permisos-usuario>
            <div class="card">
                <div class="card-header">
                    <h3>Gestión de Usuarios</h3>
                    <button @click="mostrarFormulario = !mostrarFormulario" class="btn btn-primary">
                        {{ mostrarFormulario ? '← Ocultar' : '+ Nuevo Usuario' }}
                    </button>
                </div>

                <!-- Formulario Nuevo Usuario -->
                <div v-if="mostrarFormulario && !usuarioEditandoId" style="background-color: var(--gray-50); padding: 1.5rem; border-radius: 0.375rem; margin-bottom: 1.5rem;">
                    <h4 style="margin-bottom: 1rem;">Nuevo Usuario</h4>
                    <div class="grid grid-3">
                        <div class="form-group">
                            <label for="user-username">Usuario</label>
                            <input v-model="nuevoUsuario.username" id="user-username" name="user_username" type="text" required>
                        </div>
                        <div class="form-group">
                            <label for="user-email">Email</label>
                            <input v-model="nuevoUsuario.email" id="user-email" name="user_email" type="email" required>
                        </div>
                        <div class="form-group">
                            <label for="user-password">Contraseña</label>
                            <input v-model="nuevoUsuario.password" id="user-password" name="user_password" type="password" required>
                        </div>
                    </div>
                    <div class="grid grid-3">
                        <div class="form-group">
                            <label for="user-role">Rol</label>
                            <select v-model="nuevoUsuario.role" id="user-role" name="user_role" required>
                                <option value="employee">Empleado</option>
                                <option value="admin">Administrador</option>
                            </select>
                        </div>
                        <div class="form-group" v-if="nuevoUsuario.role === 'employee'">
                            <label for="user-sucursal">Sucursal</label>
                            <select v-model="nuevoUsuario.sucursal_id" id="user-sucursal" name="user_sucursal" required>
                                <option value="">Selecciona sucursal</option>
                                <option v-for="suc in sucursales" :key="suc.id" :value="suc.id">
                                    {{ suc.nombre }}
                                </option>
                            </select>
                        </div>
                    </div>
                    <div v-if="error" class="alert alert-danger" style="margin-bottom: 1rem;">{{ error }}</div>
                    <p class="cash-register-help">Los empleados nuevos empiezan sin permisos. Después de guardar, usa el botón Accesos para habilitar sus apartados.</p>
                    <div class="btn-group">
                        <button @click="guardarUsuario" class="btn btn-success" :disabled="procesando">
                            <span v-if="!procesando">✓ Guardar Usuario</span>
                            <span v-else><span class="spinner"></span> Guardando...</span>
                        </button>
                        <button @click="cancelarFormulario" class="btn btn-secondary">Cancelar</button>
                    </div>
                </div>

                <!-- Formulario Editar Usuario -->
                <div v-if="usuarioEditandoId" style="background-color: var(--gray-50); padding: 1.5rem; border-radius: 0.375rem; margin-bottom: 1.5rem;">
                    <h4 style="margin-bottom: 1rem;">Editar Usuario</h4>
                    <div class="grid grid-2">
                        <div class="form-group">
                            <label for="edit-email">Email</label>
                            <input v-model="usuarioEdicion.email" id="edit-email" name="edit_email" type="email" required>
                        </div>
                        <div class="form-group" v-if="usuarioEdicion.role === 'employee'">
                            <label for="edit-sucursal">Sucursal</label>
                            <select v-model="usuarioEdicion.sucursal_id" id="edit-sucursal" name="edit_sucursal" required>
                                <option value="">Selecciona sucursal</option>
                                <option v-for="suc in sucursales" :key="suc.id" :value="suc.id">
                                    {{ suc.nombre }}
                                </option>
                            </select>
                        </div>
                    </div>

                    <!-- Sección de cambio de contraseña -->
                    <div style="border-top: 2px solid var(--gray-200); padding-top: 1rem; margin-top: 1rem;">
                        <h5 style="margin-bottom: 1rem;">Cambiar Contraseña</h5>
                        <div class="form-group">
                            <label for="edit-password">Nueva Contraseña</label>
                            <input v-model="usuarioEdicion.new_password" id="edit-password" name="edit_password" type="password" placeholder="Dejar vacío para no cambiar">
                        </div>
                        <small style="color: var(--gray-600);">Mínimo 6 caracteres</small>
                    </div>

                    <div v-if="error" class="alert alert-danger" style="margin-top: 1rem; margin-bottom: 1rem;">{{ error }}</div>
                    <div v-if="exito" class="alert alert-success" style="margin-top: 1rem; margin-bottom: 1rem;">{{ exito }}</div>

                    <div class="btn-group">
                        <button @click="guardarEdicionUsuario" class="btn btn-success" :disabled="procesando">
                            <span v-if="!procesando">✓ Guardar Cambios</span>
                            <span v-else><span class="spinner"></span> Guardando...</span>
                        </button>
                        <button @click="cancelarEdicion" class="btn btn-secondary">Cancelar</button>
                    </div>
                </div>

                <div v-if="loading" style="text-align: center; padding: 2rem;">
                    <span class="spinner"></span>
                </div>
                <div v-else-if="usuarios.length === 0" style="padding: 2rem; text-align: center; color: var(--gray-600);">
                    No hay usuarios
                </div>
                <div v-else style="overflow-x: auto;">
                    <table>
                        <thead>
                            <tr>
                                <th>Usuario</th>
                                <th>Email</th>
                                <th>Rol</th>
                                <th>Sucursal</th>
                                <th>Estado</th>
                                <th>Acciones</th>
                            </tr>
                        </thead>
                        <tbody>
                            <tr v-for="usuario in usuarios" :key="usuario.id">
                                <td>{{ usuario.username }}</td>
                                <td>{{ usuario.email }}</td>
                                <td><strong>{{ usuario.role === 'admin' ? '🔑 Admin' : '👤 Empleado' }}</strong></td>
                                <td>{{ usuario.sucursal_nombre || '—' }}</td>
                                <td>{{ usuario.is_active ? '✓ Activo' : '✗ Inactivo' }}</td>
                                <td>
                                    <div class="btn-group">
                                        <button class="btn btn-secondary btn-sm" @click="usuarioAccesos = usuario">Accesos</button>
                                        <button class="btn btn-primary btn-sm" @click="editarUsuario(usuario)">✏️ Editar</button>
                                        <button class="btn btn-danger btn-sm" @click="desactivarUsuario(usuario.id)">🗑 Desactivar</button>
                                    </div>
                                </td>
                            </tr>
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    `,
    data() {
        return {
            usuarios: [],
            usuarioAccesos: null,
            sucursales: [],
            mostrarFormulario: false,
            usuarioEditandoId: null,
            loading: true,
            procesando: false,
            error: '',
            exito: '',
            nuevoUsuario: {
                username: '',
                email: '',
                password: '',
                role: 'employee',
                sucursal_id: ''
            },
            usuarioEdicion: {
                email: '',
                sucursal_id: '',
                new_password: '',
                role: ''
            }
        };
    },
    methods: {
        async cargarUsuarios() {
            try {
                this.loading = true;
                const res = await axios.get(
                    `${window.location.origin}/api/admin/usuarios`,
                    { headers: { Authorization: `Bearer ${this.token}` } }
                );
                this.usuarios = res.data;
                this.error = '';
            } catch (err) {
                console.error('Error usuarios:', err.message);
                this.usuarios = [];
                this.error = err.response?.data?.error || 'Error cargando usuarios';
            } finally {
                this.loading = false;
            }
        },
        async cargarSucursales() {
            try {
                const apiUrl = window.location.origin;
                const res = await axios.get(
                    `${apiUrl}/api/admin/sucursales-publico`,
                    { headers: { Authorization: `Bearer ${this.token}` } }
                );
                this.sucursales = Array.isArray(res.data) ? res.data.filter(s => s && s.nombre) : [];
            } catch (err) {
                console.error('Error cargando sucursales:', err);
                this.error = 'Error cargando sucursales: ' + (err.response?.data?.error || err.message);
                this.sucursales = [];
            }
        },
        async guardarUsuario() {
            this.error = '';
            if (!this.nuevoUsuario.username || !this.nuevoUsuario.email || !this.nuevoUsuario.password) {
                this.error = 'Usuario, email y contraseña son requeridos';
                return;
            }
            this.procesando = true;
            try {
                await axios.post(
                    `${window.location.origin}/api/auth/register`,
                    this.nuevoUsuario,
                    { headers: { Authorization: `Bearer ${this.token}` } }
                );
                this.cancelarFormulario();
                await this.cargarUsuarios();
            } catch (err) {
                this.error = err.response?.data?.error || 'Error guardando usuario';
            } finally {
                this.procesando = false;
            }
        },
        editarUsuario(usuario) {
            this.mostrarFormulario = false;
            this.usuarioEditandoId = usuario.id;
            this.usuarioEdicion = {
                email: usuario.email,
                sucursal_id: usuario.sucursal_id || '',
                new_password: '',
                role: usuario.role
            };
            this.error = '';
            this.exito = '';
        },
        async guardarEdicionUsuario() {
            this.error = '';
            this.exito = '';
            
            if (!this.usuarioEdicion.email) {
                this.error = 'El email es requerido';
                return;
            }

            if (this.usuarioEdicion.new_password && this.usuarioEdicion.new_password.length < 6) {
                this.error = 'La contraseña debe tener al menos 6 caracteres';
                return;
            }

            this.procesando = true;

            try {
                // Actualizar datos del usuario
                const datosActualizar = {
                    email: this.usuarioEdicion.email
                };

                if (this.usuarioEdicion.role === 'employee') {
                    datosActualizar.sucursal_id = this.usuarioEdicion.sucursal_id;
                }

                await axios.put(
                    `${window.location.origin}/api/admin/usuarios/${this.usuarioEditandoId}`,
                    datosActualizar,
                    { headers: { Authorization: `Bearer ${this.token}` } }
                );

                // Si hay contraseña nueva, cambiarla
                if (this.usuarioEdicion.new_password) {
                    await axios.post(
                        `${window.location.origin}/api/admin/usuarios/${this.usuarioEditandoId}/reset-password`,
                        { new_password: this.usuarioEdicion.new_password },
                        { headers: { Authorization: `Bearer ${this.token}` } }
                    );
                }

                this.exito = 'Usuario actualizado exitosamente';
                setTimeout(() => {
                    this.cancelarEdicion();
                    this.cargarUsuarios();
                }, 500);
            } catch (err) {
                this.error = err.response?.data?.error || 'Error actualizando usuario';
                console.error('Error:', err);
            } finally {
                this.procesando = false;
            }
        },
        cancelarFormulario() {
            this.mostrarFormulario = false;
            this.nuevoUsuario = { username: '', email: '', password: '', role: 'employee', sucursal_id: '' };
            this.error = '';
        },
        cancelarEdicion() {
            this.usuarioEditandoId = null;
            this.usuarioEdicion = { email: '', sucursal_id: '', new_password: '', role: '' };
            this.error = '';
            this.exito = '';
        },
        async desactivarUsuario(id) {
            if (!confirm('¿Estás seguro de desactivar este usuario?')) return;
            try {
                await axios.put(
                    `${window.location.origin}/api/admin/usuarios/${id}`,
                    { is_active: false },
                    { headers: { Authorization: `Bearer ${this.token}` } }
                );
                await this.cargarUsuarios();
            } catch (err) {
                alert('Error: ' + (err.response?.data?.error || err.message));
            }
        }
    },
    mounted() {
        console.log('UsuariosView mounted - token:', !!this.token);
        if (this.token) {
            console.log('UsuariosView: Cargando datos...');
            this.cargarUsuarios();
            this.cargarSucursales();
        }
    },
    watch: {
        token(newToken) {
            if (newToken) {
                console.log('UsuariosView: token cambió, recargando...');
                this.cargarUsuarios();
                this.cargarSucursales();
            }
        }
    }
};

// ============= COMPONENTE: DASHBOARD (Admin) =============
const DashboardView = {
    props: ['apiUrl', 'token', 'userRole'],
    template: `
        <div>
            <div class="stats-grid">
                <div class="stat-card" style="border-left-color: #10b981;">
                    <h3>Ventas Hoy</h3>
                    <div class="value">\${{ ventasHoy }}</div>
                </div>
                <div class="stat-card" style="border-left-color: #3b82f6;">
                    <h3>Transacciones</h3>
                    <div class="value">{{ transaccionesHoy }}</div>
                </div>
                <div class="stat-card" style="border-left-color: #f59e0b;">
                    <h3>Productos</h3>
                    <div class="value">{{ totalProductos }}</div>
                </div>
                <div class="stat-card" style="border-left-color: #ef4444;">
                    <h3>Bajo Stock</h3>
                    <div class="value">{{ bajoStock }}</div>
                    <div style="font-size: 0.85rem; color: var(--gray-600); margin-top: 0.5rem;">
                        {{ itemsBajoStock }} items en bajo stock
                    </div>
                </div>
            </div>

            <div class="grid grid-2" style="gap: 2rem; margin-top: 2rem;">
                <div class="card">
                    <div class="card-header">
                        <h3>Ventas por Sucursal (Hoy)</h3>
                    </div>
                    <div v-if="ventasPorSucursal.length === 0" style="padding: 1rem; text-align: center; color: var(--gray-600);">
                        Sin datos
                    </div>
                    <div v-else>
                        <div style="max-height: 350px; margin-bottom: 1rem;">
                            <canvas ref="chartSucursales"></canvas>
                        </div>
                        <div style="overflow-x: auto;">
                            <table style="margin-top: 1rem;">
                                <thead>
                                    <tr>
                                        <th>Sucursal</th>
                                        <th>Total</th>
                                        <th>Transacciones</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    <tr v-for="venta in ventasPorSucursal" :key="venta.sucursal_id">
                                        <td>{{ venta.sucursal }}</td>
                                        <td>\${{ (venta.total || 0).toFixed(2) }}</td>
                                        <td>{{ venta.cantidad }}</td>
                                    </tr>
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>

                <div class="card">
                    <div class="card-header">
                        <h3>Top 5 Productos Vendidos</h3>
                    </div>
                    <div v-if="productosTopVenta.length === 0" style="padding: 1rem; text-align: center; color: var(--gray-600);">
                        Sin datos
                    </div>
                    <div v-else>
                        <div v-for="prod in productosTopVenta" :key="prod.id" style="padding: 0.75rem; border-bottom: 1px solid var(--gray-200);">
                            <div style="font-weight: 600; margin-bottom: 0.25rem;">{{ prod.nombre }}</div>
                            <div style="font-size: 0.875rem; color: var(--gray-600);">
                                {{ prod.cantidad }} unidades | \${{ (prod.ingresos || 0).toFixed(2) }}
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    `,
    data() {
        return {
            ventasHoy: 0,
            transaccionesHoy: 0,
            totalProductos: 0,
            bajoStock: 0,
            itemsBajoStock: 0,
            ventasPorSucursal: [],
            productosTopVenta: [],
            chartSucursalesInstance: null
        };
    },
    methods: {
        async cargarDatos() {
            try {
                // El endpoint determina hoy en CDMX, independientemente del navegador.
                
                // Ventas del día
                const resVentas = await axios.get(
                    `${window.location.origin}/api/reportes/ventas-diarias`,
                    {
                        headers: { Authorization: `Bearer ${this.token}` }
                    }
                );
                const hoy = resVentas.data.fecha;
                this.ventasHoy = (resVentas.data.total_ventas || 0).toFixed(2);
                this.transaccionesHoy = resVentas.data.cantidad_transacciones || 0;
                
                // Consolidado por sucursal
                const resConsolidado = await axios.get(
                    `${window.location.origin}/api/reportes/consolidado-sucursales`,
                    {
                        params: { fecha_inicio: hoy, fecha_fin: hoy },
                        headers: { Authorization: `Bearer ${this.token}` }
                    }
                );
                this.ventasPorSucursal = Object.values(resConsolidado.data?.por_sucursal || {});
                
                // Generar gráfica después de obtener datos
                this.$nextTick(() => {
                    this.generarGraficaSucursales();
                });
                
                // Productos vendidos
                const resProductos = await axios.get(
                    `${window.location.origin}/api/reportes/productos-vendidos`,
                    { headers: { Authorization: `Bearer ${this.token}` } }
                );
                this.productosTopVenta = (resProductos.data || []).slice(0, 5);
                
                // Productos con bajo stock
                const resBajoStock = await axios.get(
                    `${window.location.origin}/api/reportes/productos-bajo-stock`,
                    { headers: { Authorization: `Bearer ${this.token}` } }
                );
                this.bajoStock = resBajoStock.data.cantidad_bajo_stock || 0;
                this.itemsBajoStock = resBajoStock.data.items_bajo_stock || 0;
                
                // Total de productos
                const resTotalProductos = await axios.get(
                    `${window.location.origin}/api/reportes/total-productos`,
                    { headers: { Authorization: `Bearer ${this.token}` } }
                );
                this.totalProductos = resTotalProductos.data.total_productos || 0;
            } catch (err) {
                console.error('Error en DashboardView:', err);
            }
        },
        generarGraficaSucursales() {
            if (this.ventasPorSucursal.length === 0) return;

            const sucursales = this.ventasPorSucursal.map(v => v.sucursal);
            const totales = this.ventasPorSucursal.map(v => v.total || 0);
            const transacciones = this.ventasPorSucursal.map(v => v.cantidad || 0);

            if (this.chartSucursalesInstance) this.chartSucursalesInstance.destroy();

            this.chartSucursalesInstance = new Chart(this.$refs.chartSucursales, {
                type: 'bar',
                data: {
                    labels: sucursales,
                    datasets: [
                        {
                            label: 'Total Ventas',
                            data: totales,
                            backgroundColor: '#2563eb',
                            borderColor: '#1e40af',
                            borderWidth: 1,
                            yAxisID: 'y'
                        },
                        {
                            label: 'Transacciones',
                            data: transacciones,
                            backgroundColor: '#10b981',
                            borderColor: '#059669',
                            borderWidth: 1,
                            yAxisID: 'y1'
                        }
                    ]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: true,
                    interaction: {
                        mode: 'index',
                        intersect: false
                    },
                    plugins: {
                        legend: {
                            display: true,
                            position: 'bottom'
                        }
                    },
                    scales: {
                        y: {
                            type: 'linear',
                            display: true,
                            position: 'left',
                            title: {
                                display: true,
                                text: 'Total Ventas ($)'
                            },
                            ticks: {
                                callback: function(value) {
                                    return '$' + value.toLocaleString('es-AR');
                                }
                            }
                        },
                        y1: {
                            type: 'linear',
                            display: true,
                            position: 'right',
                            title: {
                                display: true,
                                text: 'Transacciones'
                            },
                            grid: {
                                drawOnChartArea: false
                            }
                        }
                    }
                }
            });
        }
    },
    mounted() {
        this.cargarDatos();
    },
    watch: {
        token(newToken) {
            if (newToken) {
                this.cargarDatos();
            }
        }
    }
};

// ============= COMPONENTE: VENTAS SIN STOCK (Admin Only) =============
const VentasSinStockView = {
    props: ['apiUrl', 'token', 'userRole'],
    template: `
        <div class="card">
            <div class="card-header">
                <h2>📦 Ventas Sin Stock</h2>
                <p style="margin-top: 0.5rem; color: var(--gray-600); font-size: 0.875rem;">
                    Productos vendidos sin stock disponible
                </p>
            </div>

            <div style="padding: 1.5rem; border-bottom: 1px solid var(--gray-200);">
                <div class="grid" style="gap: 1rem; grid-template-columns: 1fr 1fr 1fr; align-items: end;">
                    <div>
                        <label style="display: block; margin-bottom: 0.5rem; font-weight: 600;">
                            Fecha Inicio
                        </label>
                        <input 
                            v-model="filtros.fecha_inicio"
                            type="date"
                            style="width: 100%; padding: 0.5rem; border: 1px solid var(--gray-300); border-radius: 0.375rem;"
                            @change="cargarDatos(1)"
                        />
                    </div>
                    <div>
                        <label style="display: block; margin-bottom: 0.5rem; font-weight: 600;">
                            Fecha Fin
                        </label>
                        <input 
                            v-model="filtros.fecha_fin"
                            type="date"
                            style="width: 100%; padding: 0.5rem; border: 1px solid var(--gray-300); border-radius: 0.375rem;"
                            @change="cargarDatos(1)"
                        />
                    </div>
                    <button 
                        @click="limpiarFiltros"
                        style="background: var(--gray-400); padding: 0.5rem 1rem; color: white; border: none; border-radius: 0.375rem; cursor: pointer;"
                    >
                        Limpiar
                    </button>
                </div>
            </div>

            <div v-if="cargando" style="text-align: center; padding: 2rem; color: var(--gray-600);">
                Cargando...
            </div>
            <div v-else-if="ventasSinStock.length === 0" style="padding: 2rem; text-align: center; color: var(--gray-600);">
                <p>No hay ventas sin stock en este período</p>
            </div>
            <div v-else style="overflow-x: auto;">
                <table style="width: 100%; border-collapse: collapse;">
                    <thead>
                        <tr style="background: var(--gray-50); border-bottom: 2px solid var(--gray-300);">
                            <th style="padding: 0.75rem; text-align: left;">Fecha</th>
                            <th style="padding: 0.75rem; text-align: left;">Venta #</th>
                            <th style="padding: 0.75rem; text-align: left;">Producto</th>
                            <th style="padding: 0.75rem; text-align: left;">Código</th>
                            <th style="padding: 0.75rem; text-align: right;">Cantidad</th>
                            <th style="padding: 0.75rem; text-align: right;">Costo Unit.</th>
                            <th style="padding: 0.75rem; text-align: right;">Costo Total</th>
                            <th style="padding: 0.75rem; text-align: left;">Sucursal</th>
                            <th style="padding: 0.75rem; text-align: left;">Cajero</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr 
                            v-for="venta in ventasSinStock" 
                            :key="venta.detalle_id"
                            style="border-bottom: 1px solid var(--gray-200); hover: {background: var(--gray-50)}"
                        >
                            <td style="padding: 0.75rem;">
                                {{ new Date(venta.fecha_venta).toLocaleDateString('es-MX', {year: 'numeric', month: '2-digit', day: '2-digit'}) }}
                            </td>
                            <td style="padding: 0.75rem; font-weight: 600; color: #2563eb;">
                                {{ venta.numero_venta }}
                            </td>
                            <td style="padding: 0.75rem;">{{ venta.producto_nombre }}</td>
                            <td style="padding: 0.75rem; font-family: monospace; font-size: 0.875rem;">
                                {{ venta.producto_codigo }}
                            </td>
                            <td style="padding: 0.75rem; text-align: right; font-weight: 600;">
                                {{ venta.cantidad_vendida }}
                            </td>
                            <td style="padding: 0.75rem; text-align: right;">
                                \${{ venta.costo_unitario.toFixed(2) }}
                            </td>
                            <td style="padding: 0.75rem; text-align: right; font-weight: 600; color: #ef4444;">
                                \${{ venta.costo_total.toFixed(2) }}
                            </td>
                            <td style="padding: 0.75rem;">{{ venta.sucursal }}</td>
                            <td style="padding: 0.75rem;">{{ venta.cajero }}</td>
                        </tr>
                    </tbody>
                </table>
            </div>

            <div v-if="ventasSinStock.length > 0" style="padding: 1rem; border-top: 1px solid var(--gray-200); text-align: right; color: var(--gray-600);">
                <strong>Total sin stock:</strong> \${{ totalSinStock.toFixed(2) }}
            </div>

            <div v-if="pagination.total > 0" style="padding: 1rem; display: flex; gap: 1rem; justify-content: center; align-items: center; flex-wrap: wrap; border-top: 1px solid var(--gray-200);">
                <div style="display: flex; gap: 0.5rem; align-items: center;">
                    <label style="font-size: 0.875rem; white-space: nowrap;">Mostrar:</label>
                    <select v-model.number="pagination.per_page" @change="cambiarItemsPorPagina" style="padding: 0.375rem; border: 1px solid var(--gray-300); border-radius: 0.375rem;">
                        <option :value="5">5</option>
                        <option :value="10">10</option>
                        <option :value="15">15</option>
                        <option :value="20">20</option>
                    </select>
                </div>
                <div style="display: flex; gap: 0.5rem; align-items: center;">
                    <button @click="irAPagina(paginaActual - 1)" :disabled="paginaActual === 1" class="btn btn-secondary btn-sm">← Anterior</button>
                    <span style="min-width: 160px; text-align: center;">Página {{ paginaActual }} de {{ pagination.pages }} (Total: {{ pagination.total }})</span>
                    <button @click="irAPagina(paginaActual + 1)" :disabled="paginaActual === pagination.pages" class="btn btn-secondary btn-sm">Siguiente →</button>
                </div>
            </div>
        </div>
    `,
    data() {
        return {
            ventasSinStock: [],
            cargando: false,
            filtros: {
                fecha_inicio: '',
                fecha_fin: ''
            },
            pagination: {
                page: 1,
                per_page: 5,
                total: 0,
                pages: 1
            },
            paginaActual: 1
        };
    },
    computed: {
        totalSinStock() {
            return this.ventasSinStock.reduce((sum, venta) => sum + venta.costo_total, 0);
        }
    },
    methods: {
        async cargarDatos(page = 1) {
            this.cargando = true;
            try {
                const params = {
                    page: page,
                    per_page: this.pagination.per_page
                };

                if (this.filtros.fecha_inicio) {
                    params.fecha_inicio = this.filtros.fecha_inicio;
                }
                if (this.filtros.fecha_fin) {
                    params.fecha_fin = this.filtros.fecha_fin;
                }

                const response = await axios.get(
                    `${window.location.origin}/api/ventas/sin-stock`,
                    {
                        params,
                        headers: { Authorization: `Bearer ${this.token}` }
                    }
                );

                this.ventasSinStock = response.data.ventas_sin_stock || [];
                this.pagination = response.data.pagination || {};
                this.paginaActual = page;
            } catch (error) {
                console.error('Error cargando ventas sin stock:', error);
                this.$emit('show-alert', 'Error al cargar datos', 'error');
            } finally {
                this.cargando = false;
            }
        },
        limpiarFiltros() {
            this.filtros.fecha_inicio = '';
            this.filtros.fecha_fin = '';
            this.cargarDatos(1);
        },
        irAPagina(page) {
            if (page >= 1 && page <= this.pagination.pages) {
                this.cargarDatos(page);
            }
        },
        cambiarItemsPorPagina() {
            this.cargarDatos(1);
        }
    },
    mounted() {
        this.cargarDatos();
    }
};

// ============= COMPONENTE: SUCURSALES (Admin) =============
const SucursalesView = {
    props: ['apiUrl', 'token', 'userRole'],
    template: `
        <div>
            <div class="card">
                <div class="card-header">
                    <h3>Gestión de Sucursales</h3>
                    <div class="btn-group">
                        <button @click="mostrarFormulario = !mostrarFormulario" class="btn btn-primary">
                            {{ mostrarFormulario ? '← Ocultar' : '+ Nueva Sucursal' }}
                        </button>
                    </div>
                </div>

                <!-- Formulario de nueva sucursal -->
                <div v-if="mostrarFormulario" style="background-color: var(--gray-50); padding: 1.5rem; border-radius: 0.375rem; margin-bottom: 1.5rem;">
                    <h4 style="margin-bottom: 1rem;">{{ formularioEditando ? 'Editar Sucursal' : 'Nueva Sucursal' }}</h4>
                    <div class="grid grid-2">
                        <div class="form-group">
                            <label for="sucursal-nombre">Nombre *</label>
                            <input v-model="nuevoFormulario.nombre" id="sucursal-nombre" name="sucursal_nombre" type="text" placeholder="Ej: Sucursal Centro" required>
                        </div>
                        <div class="form-group">
                            <label for="sucursal-ciudad">Ciudad *</label>
                            <input v-model="nuevoFormulario.ciudad" id="sucursal-ciudad" name="sucursal_ciudad" type="text" placeholder="Ej: Buenos Aires" required>
                        </div>
                    </div>
                    <div class="grid grid-2">
                        <div class="form-group">
                            <label for="sucursal-direccion">Dirección *</label>
                            <input v-model="nuevoFormulario.direccion" id="sucursal-direccion" name="sucursal_direccion" type="text" placeholder="Ej: Av. Principal 123" required>
                        </div>
                        <div class="form-group">
                            <label for="sucursal-telefono">Teléfono</label>
                            <input v-model="nuevoFormulario.telefono" id="sucursal-telefono" name="sucursal_telefono" type="text" placeholder="Ej: 1123456789">
                        </div>
                    </div>
                    
                    <div v-if="error" class="alert alert-danger" style="margin-bottom: 1rem;">
                        {{ error }}
                    </div>

                    <div class="btn-group">
                        <button @click="guardarSucursal" class="btn btn-success" :disabled="procesando">
                            <span v-if="!procesando">✓ Guardar</span>
                            <span v-else><span class="spinner"></span> Guardando...</span>
                        </button>
                        <button @click="cancelarFormulario" class="btn btn-secondary">Cancelar</button>
                    </div>
                </div>

                <!-- Tabla de sucursales -->
                <div v-if="loading" style="text-align: center; padding: 2rem;">
                    <span class="spinner"></span>
                </div>

                <div v-else-if="sucursales.length === 0" style="padding: 2rem; text-align: center; color: var(--gray-600);">
                    No hay sucursales registradas
                </div>

                <table v-else>
                    <thead>
                        <tr>
                            <th>Nombre</th>
                            <th>Ciudad</th>
                            <th>Dirección</th>
                            <th>Teléfono</th>
                            <th>Acciones</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr v-for="sucursal in sucursales" :key="sucursal.id">
                            <td><strong>{{ sucursal.nombre }}</strong></td>
                            <td>{{ sucursal.ciudad }}</td>
                            <td>{{ sucursal.direccion }}</td>
                            <td>{{ sucursal.telefono || '-' }}</td>
                            <td>
                                <div class="btn-group">
                                    <button @click="editarSucursal(sucursal)" class="btn btn-primary btn-sm">✏️ Editar</button>
                                    <button @click="eliminarSucursal(sucursal)" class="btn btn-danger btn-sm">🗑 Eliminar</button>
                                </div>
                            </td>
                        </tr>
                    </tbody>
                </table>

                <div v-if="exito" class="alert alert-success" style="margin-top: 1rem;">
                    {{ exito }}
                </div>
            </div>
        </div>
    `,
    data() {
        return {
            sucursales: [],
            nuevoFormulario: {
                nombre: '',
                ciudad: '',
                direccion: '',
                telefono: ''
            },
            mostrarFormulario: false,
            formularioEditando: false,
            sucursalEditandoId: null,
            loading: true,
            procesando: false,
            error: '',
            exito: ''
        };
    },
    methods: {
        async cargarSucursales() {
            try {
                this.loading = true;
                const res = await axios.get(
                    `${window.location.origin}/api/admin/sucursales`,
                    { headers: { Authorization: `Bearer ${this.token}` } }
                );
                this.sucursales = Array.isArray(res.data) ? res.data.filter(s => s && s.nombre) : [];
                this.error = '';
            } catch (err) {
                console.error('Error sucursales:', err.message);
                this.error = err.response?.data?.error || 'Error cargando sucursales';
                this.sucursales = [];
            } finally {
                this.loading = false;
            }
        },
        editarSucursal(sucursal) {
            this.formularioEditando = true;
            this.sucursalEditandoId = sucursal.id;
            this.nuevoFormulario = {
                nombre: sucursal.nombre,
                ciudad: sucursal.ciudad,
                direccion: sucursal.direccion,
                telefono: sucursal.telefono || ''
            };
            this.mostrarFormulario = true;
            this.error = '';
            this.exito = '';
        },
        cancelarFormulario() {
            this.mostrarFormulario = false;
            this.formularioEditando = false;
            this.sucursalEditandoId = null;
            this.nuevoFormulario = {
                nombre: '',
                ciudad: '',
                direccion: '',
                telefono: ''
            };
            this.error = '';
        },
        async guardarSucursal() {
            this.error = '';
            this.exito = '';
            
            if (!this.nuevoFormulario.nombre || !this.nuevoFormulario.ciudad || !this.nuevoFormulario.direccion) {
                this.error = 'Los campos Nombre, Ciudad y Dirección son requeridos';
                return;
            }

            this.procesando = true;
            
            try {
                if (this.formularioEditando) {
                    // Actualizar
                    const res = await axios.put(
                        `${window.location.origin}/api/admin/sucursales/${this.sucursalEditandoId}`,
                        this.nuevoFormulario,
                        { headers: { Authorization: `Bearer ${this.token}` } }
                    );
                    this.exito = 'Sucursal actualizada exitosamente';
                } else {
                    // Crear
                    const res = await axios.post(
                        `${window.location.origin}/api/admin/sucursales`,
                        this.nuevoFormulario,
                        { headers: { Authorization: `Bearer ${this.token}` } }
                    );
                    this.exito = 'Sucursal creada exitosamente';
                }
                
                // Recargar lista
                setTimeout(() => {
                    this.cargarSucursales();
                    this.cancelarFormulario();
                }, 500);
            } catch (err) {
                this.error = err.response?.data?.error || 'Error guardando sucursal';
                console.error('Error:', err);
            } finally {
                this.procesando = false;
            }
        },
        async eliminarSucursal(sucursal) {
            if (!confirm(`¿Estás seguro de que deseas eliminar la sucursal "${sucursal.nombre}"?`)) {
                return;
            }

            this.error = '';
            this.exito = '';
            
            try {
                await axios.delete(
                    `${window.location.origin}/api/admin/sucursales/${sucursal.id}`,
                    { headers: { Authorization: `Bearer ${this.token}` } }
                );
                this.exito = 'Sucursal eliminada exitosamente';
                
                // Recargar lista
                setTimeout(() => {
                    this.cargarSucursales();
                }, 500);
            } catch (err) {
                this.error = err.response?.data?.error || 'Error eliminando sucursal';
                console.error('Error:', err);
            }
        }
    },
    mounted() {
        console.log('SucursalesView mounted - token:', !!this.token);
        if (this.token) {
            console.log('SucursalesView: Cargando datos...');
            this.cargarSucursales();
        }
    },
    watch: {
        token(newToken) {
            if (newToken) {
                console.log('SucursalesView: token cambió, recargando...');
                this.cargarSucursales();
            }
        }
    }
};

// ============= COMPONENTE: CATEGORÍAS (Admin) =============
const CategoriasView = {
    props: ['apiUrl', 'token', 'userRole'],
    template: `
        <div>
            <div class="card">
                <div class="card-header">
                    <h3>Gestión de Categorías</h3>
                    <div class="btn-group">
                        <button v-if="$root.puede('categorias', 'crear')" @click="mostrarFormulario = !mostrarFormulario" class="btn btn-primary">
                            {{ mostrarFormulario ? '← Ocultar' : '+ Nueva Categoría' }}
                        </button>
                    </div>
                </div>

                <!-- Formulario de nueva categoría -->
                <div v-if="mostrarFormulario" style="background-color: var(--gray-50); padding: 1.5rem; border-radius: 0.375rem; margin-bottom: 1.5rem;">
                    <h4 style="margin-bottom: 1rem;">{{ formularioEditando ? 'Editar Categoría' : 'Nueva Categoría' }}</h4>
                    <div class="grid grid-2">
                        <div class="form-group">
                            <label for="cat-nombre">Nombre *</label>
                            <input v-model="nuevoFormulario.nombre" id="cat-nombre" name="cat_nombre" type="text" required>
                        </div>
                        <div class="form-group">
                            <label for="cat-descripcion">Descripción</label>
                            <input v-model="nuevoFormulario.descripcion" id="cat-descripcion" name="cat_descripcion" type="text">
                        </div>
                    </div>
                    
                    <div v-if="error" class="alert alert-danger" style="margin-bottom: 1rem;">{{ error }}</div>

                    <div class="btn-group">
                        <button v-if="$root.puede('categorias', 'crear') || $root.puede('categorias', 'editar')" @click="guardarCategoria" class="btn btn-success" :disabled="procesando">
                            <span v-if="!procesando">✓ Guardar</span>
                            <span v-else><span class="spinner"></span> Guardando...</span>
                        </button>
                        <button @click="cancelarFormulario" class="btn btn-secondary">Cancelar</button>
                    </div>
                </div>

                <!-- Tabla de categorías -->
                <div v-if="loading" style="text-align: center; padding: 2rem;">
                    <span class="spinner"></span>
                </div>

                <div v-else-if="categorias.length === 0" style="padding: 2rem; text-align: center; color: var(--gray-600);">
                    No hay categorías registradas
                </div>

                <table v-else>
                    <thead>
                        <tr>
                            <th>Nombre</th>
                            <th>Descripción</th>
                            <th>Acciones</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr v-for="categoria in categorias" :key="categoria.id">
                            <td><strong>{{ categoria.nombre }}</strong></td>
                            <td>{{ categoria.descripcion || '-' }}</td>
                            <td>
                                <div class="btn-group">
                                    <button v-if="$root.puede('categorias', 'editar')" @click="editarCategoria(categoria)" class="btn btn-primary btn-sm">✏️ Editar</button>
                                    <button v-if="$root.puede('categorias', 'eliminar')" @click="eliminarCategoria(categoria)" class="btn btn-danger btn-sm">🗑 Eliminar</button>
                                </div>
                            </td>
                        </tr>
                    </tbody>
                </table>

                <div v-if="exito" class="alert alert-success" style="margin-top: 1rem;">
                    {{ exito }}
                </div>
            </div>
        </div>
    `,
    data() {
        return {
            categorias: [],
            nuevoFormulario: {
                nombre: '',
                descripcion: ''
            },
            mostrarFormulario: false,
            formularioEditando: false,
            categoriaEditandoId: null,
            loading: true,
            procesando: false,
            error: '',
            exito: ''
        };
    },
    methods: {
        async cargarCategorias() {
            try {
                this.loading = true;
                const res = await axios.get(
                    `${window.location.origin}/api/productos/categorias`,
                    { headers: { Authorization: `Bearer ${this.token}` } }
                );
                this.categorias = Array.isArray(res.data) ? res.data.filter(c => c && c.nombre) : [];
                this.error = '';
            } catch (err) {
                console.error('Error categorias:', err.message);
                this.error = err.response?.data?.error || 'Error cargando categorías';
                this.categorias = [];
            } finally {
                this.loading = false;
            }
        },
        editarCategoria(categoria) {
            this.formularioEditando = true;
            this.categoriaEditandoId = categoria.id;
            this.nuevoFormulario = {
                nombre: categoria.nombre,
                descripcion: categoria.descripcion || ''
            };
            this.mostrarFormulario = true;
            this.error = '';
            this.exito = '';
        },
        cancelarFormulario() {
            this.mostrarFormulario = false;
            this.formularioEditando = false;
            this.categoriaEditandoId = null;
            this.nuevoFormulario = {
                nombre: '',
                descripcion: ''
            };
            this.error = '';
        },
        async guardarCategoria() {
            this.error = '';
            this.exito = '';
            
            if (!this.nuevoFormulario.nombre) {
                this.error = 'El nombre es requerido';
                return;
            }

            this.procesando = true;
            
            try {
                if (this.formularioEditando) {
                    await axios.put(
                        `${window.location.origin}/api/productos/categorias/${this.categoriaEditandoId}`,
                        this.nuevoFormulario,
                        { headers: { Authorization: `Bearer ${this.token}` } }
                    );
                    this.exito = 'Categoría actualizada exitosamente';
                } else {
                    await axios.post(
                        `${window.location.origin}/api/productos/categorias`,
                        this.nuevoFormulario,
                        { headers: { Authorization: `Bearer ${this.token}` } }
                    );
                    this.exito = 'Categoría creada exitosamente';
                }
                
                setTimeout(() => {
                    this.cargarCategorias();
                    this.cancelarFormulario();
                }, 500);
            } catch (err) {
                this.error = err.response?.data?.error || 'Error guardando categoría';
                console.error('Error:', err);
            } finally {
                this.procesando = false;
            }
        },
        async eliminarCategoria(categoria) {
            if (!confirm(`¿Estás seguro de que deseas eliminar la categoría "${categoria.nombre}"?`)) {
                return;
            }

            this.error = '';
            this.exito = '';
            
            try {
                await axios.delete(
                    `${window.location.origin}/api/productos/categorias/${categoria.id}`,
                    { headers: { Authorization: `Bearer ${this.token}` } }
                );
                this.exito = 'Categoría eliminada exitosamente';
                
                setTimeout(() => {
                    this.cargarCategorias();
                }, 500);
            } catch (err) {
                this.error = err.response?.data?.error || 'Error eliminando categoría';
                console.error('Error:', err);
            }
        }
    },
    mounted() {
        console.log('CategoriasView mounted - token:', !!this.token);
        if (this.token) {
            console.log('CategoriasView: Cargando datos...');
            this.cargarCategorias();
        }
    },
    watch: {
        token(newToken) {
            if (newToken) {
                console.log('CategoriasView: token cambió, recargando...');
                this.cargarCategorias();
            }
        }
    }
};

// ============= COMPONENTE: SUBCATEGORÍAS (Admin) =============
const SubcategoriasView = {
    props: ['apiUrl', 'token', 'userRole'],
    template: `
        <div>
            <div class="card">
                <div class="card-header">
                    <h3>Gestión de Subcategorías</h3>
                    <div class="btn-group">
                        <button v-if="$root.puede('subcategorias', 'crear')" @click="mostrarFormulario = !mostrarFormulario" class="btn btn-primary">
                            {{ mostrarFormulario ? '← Ocultar' : '+ Nueva Subcategoría' }}
                        </button>
                    </div>
                </div>

                <!-- Formulario de nueva/editar subcategoría -->
                <div v-if="mostrarFormulario" style="background-color: var(--gray-50); padding: 1.5rem; border-radius: 0.375rem; margin-bottom: 1.5rem;">
                    <h4 style="margin-bottom: 1rem;">{{ nuevoFormulario.id ? 'Editar Subcategoría' : 'Nueva Subcategoría' }}</h4>
                    <div class="grid grid-3">
                        <div class="form-group">
                            <label for="subcat-categoria">Categoría *</label>
                            <select v-model="nuevoFormulario.categoria_id" id="subcat-categoria" name="subcat_categoria" required>
                                <option value="">Selecciona categoría</option>
                                <option v-for="cat in categorias" :key="cat.id" :value="cat.id">
                                    {{ cat.nombre }}
                                </option>
                            </select>
                        </div>
                        <div class="form-group">
                            <label for="subcat-nombre">Nombre *</label>
                            <input v-model="nuevoFormulario.nombre" id="subcat-nombre" name="subcat_nombre" type="text" required>
                        </div>
                        <div class="form-group">
                            <label for="subcat-descripcion">Descripción</label>
                            <input v-model="nuevoFormulario.descripcion" id="subcat-descripcion" name="subcat_descripcion" type="text">
                        </div>
                    </div>
                    
                    <div v-if="error" class="alert alert-danger" style="margin-bottom: 1rem;">{{ error }}</div>

                    <div class="btn-group">
                        <button v-if="$root.puede('subcategorias', 'crear') || $root.puede('subcategorias', 'editar')" @click="guardarSubcategoria" class="btn btn-success" :disabled="procesando">
                            <span v-if="!procesando">{{ nuevoFormulario.id ? '✓ Actualizar' : '✓ Guardar' }}</span>
                            <span v-else><span class="spinner"></span> Guardando...</span>
                        </button>
                        <button @click="cancelarFormulario" class="btn btn-secondary">Cancelar</button>
                    </div>
                </div>

                <!-- Tabla de subcategorías -->
                <div v-if="loading" style="text-align: center; padding: 2rem;">
                    <span class="spinner"></span>
                </div>

                <div v-else-if="subcategorias.length === 0" style="padding: 2rem; text-align: center; color: var(--gray-600);">
                    No hay subcategorías registradas
                </div>

                <table v-else>
                    <thead>
                        <tr>
                            <th>Categoría</th>
                            <th>Subcategoría</th>
                            <th>Descripción</th>
                            <th>Acciones</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr v-for="subcat in subcategorias" :key="subcat.id">
                            <td><strong>{{ obtenerNombreCategoria(subcat.categoria_id) }}</strong></td>
                            <td>{{ subcat.nombre }}</td>
                            <td>{{ subcat.descripcion || '-' }}</td>
                            <td>
                                <div class="btn-group">
                                    <button v-if="$root.puede('subcategorias', 'editar')" @click="editarSubcategoria(subcat)" class="btn btn-primary btn-sm">✏️ Editar</button>
                                    <button v-if="$root.puede('subcategorias', 'eliminar')" @click="eliminarSubcategoria(subcat)" class="btn btn-danger btn-sm">🗑 Eliminar</button>
                                </div>
                            </td>
                        </tr>
                    </tbody>
                </table>

                <div v-if="exito" class="alert alert-success" style="margin-top: 1rem;">
                    {{ exito }}
                </div>
            </div>
        </div>
    `,
    data() {
        return {
            subcategorias: [],
            categorias: [],
            nuevoFormulario: {
                id: null,
                categoria_id: '',
                nombre: '',
                descripcion: ''
            },
            mostrarFormulario: false,
            loading: true,
            procesando: false,
            error: '',
            exito: ''
        };
    },
    methods: {
        async cargarSubcategorias() {
            try {
                this.loading = true;
                const res = await axios.get(
                    `${window.location.origin}/api/productos/subcategorias`,
                    { headers: { Authorization: `Bearer ${this.token}` } }
                );
                this.subcategorias = Array.isArray(res.data) ? res.data.filter(s => s && s.nombre) : [];
                this.error = '';
            } catch (err) {
                console.error('Error subcategorias:', err.message);
                this.error = err.response?.data?.error || 'Error cargando subcategorías';
                this.subcategorias = [];
            } finally {
                this.loading = false;
            }
        },
        async cargarCategorias() {
            try {
                const res = await axios.get(
                    `${window.location.origin}/api/productos/categorias`,
                    { headers: { Authorization: `Bearer ${this.token}` } }
                );
                this.categorias = Array.isArray(res.data) ? res.data.filter(c => c && c.nombre) : [];
            } catch (err) {
                console.error('Error cargando categorías:', err);
                this.categorias = [];
            }
        },
        obtenerNombreCategoria(categoriaId) {
            const cat = this.categorias.find(c => c.id === categoriaId);
            return cat ? cat.nombre : 'Desconocida';
        },
        cancelarFormulario() {
            this.mostrarFormulario = false;
            this.nuevoFormulario = {
                id: null,
                categoria_id: '',
                nombre: '',
                descripcion: ''
            };
            this.error = '';
        },
        editarSubcategoria(subcat) {
            this.nuevoFormulario = {
                id: subcat.id,
                categoria_id: subcat.categoria_id,
                nombre: subcat.nombre,
                descripcion: subcat.descripcion || ''
            };
            this.mostrarFormulario = true;
            this.error = '';
        },
        async guardarSubcategoria() {
            this.error = '';
            this.exito = '';
            
            if (!this.nuevoFormulario.nombre || !this.nuevoFormulario.categoria_id) {
                this.error = 'Nombre y categoría son requeridos';
                return;
            }

            this.procesando = true;
            const isEditing = !!this.nuevoFormulario.id;
            const payload = {
                categoria_id: this.nuevoFormulario.categoria_id,
                nombre: this.nuevoFormulario.nombre,
                descripcion: this.nuevoFormulario.descripcion
            };
            
            try {
                if (isEditing) {
                    // Actualizar subcategoría existente
                    await axios.put(
                        `${window.location.origin}/api/productos/subcategorias/${this.nuevoFormulario.id}`,
                        payload,
                        { headers: { Authorization: `Bearer ${this.token}` } }
                    );
                    this.exito = 'Subcategoría actualizada exitosamente';
                } else {
                    // Crear nueva subcategoría
                    await axios.post(
                        `${window.location.origin}/api/productos/subcategorias`,
                        payload,
                        { headers: { Authorization: `Bearer ${this.token}` } }
                    );
                    this.exito = 'Subcategoría creada exitosamente';
                }
                
                setTimeout(() => {
                    this.cargarSubcategorias();
                    this.cancelarFormulario();
                }, 500);
            } catch (err) {
                this.error = err.response?.data?.error || 'Error guardando subcategoría';
                console.error('Error:', err);
            } finally {
                this.procesando = false;
            }
        },
        async eliminarSubcategoria(subcat) {
            if (!confirm(`¿Estás seguro de que deseas eliminar la subcategoría "${subcat.nombre}"?`)) {
                return;
            }

            this.error = '';
            this.exito = '';
            
            try {
                await axios.delete(
                    `${window.location.origin}/api/productos/subcategorias/${subcat.id}`,
                    { headers: { Authorization: `Bearer ${this.token}` } }
                );
                this.exito = 'Subcategoría eliminada exitosamente';
                
                setTimeout(() => {
                    this.cargarSubcategorias();
                }, 500);
            } catch (err) {
                this.error = err.response?.data?.error || 'Error eliminando subcategoría';
                console.error('Error:', err);
            }
        }
    },
    mounted() {
        console.log('SubcategoriasView mounted - token:', !!this.token);
        if (this.token) {
            console.log('SubcategoriasView: Cargando datos...');
            this.cargarSubcategorias();
            this.cargarCategorias();
        }
    },
    watch: {
        token(newToken) {
            if (newToken) {
                console.log('SubcategoriasView: token cambió, recargando...');
                this.cargarSubcategorias();
                this.cargarCategorias();
            }
        }
    }
};

// ============= COMPONENTE: VENTAS DEL DÍA (Empleado) =============
const VentasDelDiaView = {
    template: `
        <div class="card">
            <div class="card-header bg-primary text-white">
                <h5 class="mb-0">Ventas del Día</h5>
            </div>
            <div class="card-body">
                <!-- Spinner -->
                <div v-if="loading" class="text-center py-5">
                    <div class="spinner-border text-primary" role="status">
                        <span class="visually-hidden">Cargando...</span>
                    </div>
                </div>

                <!-- Errores -->
                <div v-if="error && !loading" class="alert alert-danger alert-dismissible fade show" role="alert">
                    {{ error }}
                    <button type="button" class="btn-close" @click="error = ''" aria-label="Close"></button>
                </div>

                <!-- Resumen de totales -->
                <div v-if="!loading && ventas.length > 0" class="row mb-4">
                    <div class="col-md-3">
                        <div class="card text-center">
                            <div class="card-body">
                                <h6 class="card-title">Total General</h6>
                                <p class="h5 text-primary">{{ formatoMoneda(totales.total) }}</p>
                            </div>
                        </div>
                    </div>
                    <div class="col-md-3">
                        <div class="card text-center">
                            <div class="card-body">
                                <h6 class="card-title">Efectivo</h6>
                                <p class="h5 text-success">{{ formatoMoneda(totales.efectivo) }}</p>
                            </div>
                        </div>
                    </div>
                    <div class="col-md-3">
                        <div class="card text-center">
                            <div class="card-body">
                                <h6 class="card-title">Tarjeta</h6>
                                <p class="h5 text-info">{{ formatoMoneda(totales.tarjeta) }}</p>
                            </div>
                        </div>
                    </div>
                    <div class="col-md-3">
                        <div class="card text-center">
                            <div class="card-body">
                                <h6 class="card-title">Transferencia</h6>
                                <p class="h5 text-warning">{{ formatoMoneda(totales.transferencia) }}</p>
                            </div>
                        </div>
                    </div>
                </div>

                <!-- Tabla de ventas -->
                <div v-if="!loading && ventas.length > 0" class="table-responsive">
                    <table class="table table-striped table-hover">
                        <thead class="table-dark">
                            <tr>
                                <th>Venta #</th>
                                <th>Hora</th>
                                <th>Productos</th>
                                <th>Métodos de Pago</th>
                                <th>Total</th><th v-if="$root.puede('ventas-del-dia', 'editar')">Correcciones</th>
                            </tr>
                        </thead>
                        <tbody>
                            <tr v-for="venta in ventas" :key="venta.id" class="align-middle">
                                <td>
                                    <strong>{{ venta.numero_venta }}</strong>
                                </td>
                                <td>{{ formatoHora(venta.created_at) }}</td>
                                <td>
                                    <small>
                                        <div v-for="detalle in venta.detalles" :key="detalle.id">
                                            {{ detalle.cantidad }}x {{ detalle.producto_nombre }}
                                        </div>
                                    </small>
                                </td>
                                <td>
                                    <div v-for="pago in venta.pagos" :key="pago.id" class="mb-2">
                                        <span class="badge bg-secondary">
                                            {{ capitalizarPalabra(pago.metodo_pago) }}: {{ formatoMoneda(pago.monto) }}
                                        </span>
                                    </div>
                                    <button 
                                        v-if="ventaPagosEditables(venta) && $root.puede('ventas', 'editar_pagos')"
                                        class="btn btn-sm btn-outline-primary mt-2"
                                        @click="mostrarFormularioPago(venta)"
                                    >
                                        Editar Pagos
                                    </button>
                                </td>
                                <td><strong>{{ formatoMoneda(venta.total) }}</strong></td>
                                <td v-if="$root.puede('ventas-del-dia', 'editar')"><button class="btn btn-primary btn-sm" @click="abrirEdicion(venta)">{{ venta.bloqueo_edicion ? 'Ver historial' : 'Editar venta' }}</button><small style="display:block">{{ venta.bloqueo_edicion }}</small></td>
                            </tr>
                        </tbody>
                    </table>
                </div>

                <!-- Mensaje si no hay ventas -->
                <div v-if="!loading && ventas.length === 0" class="alert alert-info">
                    No hay ventas registradas en el día.
                </div>
            </div>

            <div v-if="edicion" class="modal-overlay" style="z-index:1002" @click.self="cerrarEdicion">
                <section class="modal" role="dialog" aria-modal="true" aria-labelledby="titulo-edicion-venta" style="max-width:1000px;width:95%;max-height:90vh;overflow-y:auto">
                    <div class="card-header"><h3 id="titulo-edicion-venta">Corregir venta {{ edicion.numero }}</h3><button class="modal-close" @click="cerrarEdicion" :disabled="guardandoEdicion" aria-label="Cerrar">✕</button></div>
                    <p v-if="errorEdicion" class="alert alert-danger" role="alert">{{ errorEdicion }}</p>
                    <p v-if="edicion.bloqueo" class="alert alert-warning">{{ edicion.bloqueo }}</p>
                    <form v-else @submit.prevent="guardarEdicion">
                        <fieldset :disabled="guardandoEdicion" style="border:0;padding:0">
                            <div class="form-group"><label for="buscar-producto-correccion">Cambiar producto por nombre o código</label><input id="buscar-producto-correccion" v-model="busquedaEdicion" placeholder="Ej.: cargador tipo C"></div>
                            <div v-for="d in edicion.detalles" :key="d.id" class="grid grid-3" style="margin-bottom:1rem">
                                <div class="form-group"><label>Producto<select v-model="d.producto_id" required><option v-for="p in opcionesEdicion(d)" :key="p.id" :value="p.id">{{ p.codigo }} · {{ p.nombre }}</option></select></label></div>
                                <div class="form-group"><label>Cantidad<input v-model.number="d.cantidad" type="number" min="1" max="1000000" step="1" required></label></div>
                                <div class="form-group"><label>Precio de venta unitario<input v-model.number="d.precio_unitario" type="number" min="0" step="0.01" required></label></div>
                            </div>
                            <p><strong>Nuevo total: {{ formatoMoneda(totalEdicion) }}</strong></p>
                            <div v-for="(p,i) in edicion.pagos" :key="i" class="grid grid-3" style="margin-bottom:1rem"><div class="form-group"><label>Método de pago<select v-model="p.metodo_pago" required><option value="efectivo">Efectivo</option><option value="tarjeta">Tarjeta</option><option value="transferencia">Transferencia</option></select></label></div><div class="form-group"><label>Importe<input v-model.number="p.monto" type="number" min="0" step="0.01" required></label></div><button v-if="edicion.pagos.length>1" type="button" class="btn btn-secondary" @click="edicion.pagos.splice(i,1)">Quitar pago</button></div>
                            <button type="button" class="btn btn-secondary" @click="edicion.pagos.push({metodo_pago:'efectivo',monto:0})">Agregar pago</button>
                            <p>Diferencia por distribuir: {{ formatoMoneda(totalEdicion-edicion.pagos.reduce((s,p)=>s+Number(p.monto||0),0)) }}</p>
                            <div class="form-group"><label for="motivo-correccion">Motivo de la corrección</label><textarea id="motivo-correccion" v-model="edicion.motivo" maxlength="500" required></textarea></div>
                            <p>Al guardar se ajustarán inventario y pagos. Si no hay existencias suficientes, se registrará como venta sin stock.</p>
                            <div class="btn-group"><button type="button" class="btn btn-secondary" @click="cerrarEdicion">Cancelar</button><button class="btn btn-success" type="submit">{{ guardandoEdicion?'Guardando…':'Guardar corrección' }}</button></div>
                        </fieldset>
                    </form>
                    <h4 style="margin-top:1rem">Historial de correcciones</h4><p v-if="!edicion.historial.length">Sin correcciones registradas.</p>
                    <details v-for="(h,i) in edicion.historial" :key="i"><summary>{{ new Date(h.fecha).toLocaleString('es-MX',{timeZone:'America/Mexico_City'}) }} · {{ h.usuario }} · {{ h.motivo }}</summary><div v-for="lado in ['antes','despues']" :key="lado"><strong>{{ lado==='antes'?'Antes':'Después' }} · {{ formatoMoneda(h[lado].total) }}</strong><p v-for="d in h[lado].detalles" :key="d.id">{{ d.cantidad }} × {{ d.producto_nombre }} · {{ formatoMoneda(d.precio_unitario) }} c/u</p><p v-for="p in h[lado].pagos" :key="p.metodo_pago">{{ p.metodo_pago }}: {{ formatoMoneda(p.monto) }}</p></div></details>
                </section>
            </div>
            <!-- Modal para editar pagos mixtos -->
            <!-- Modal Desglose de Pagos -->
            <div v-if="ventaSeleccionada" class="modal-overlay" style="z-index: 1001;">
                <div class="modal" style="max-width: 550px;">
                    
                    <!-- Header -->
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 1.5rem;">
                        <h3 style="margin: 0;">📋 Desglose de Pagos - {{ ventaSeleccionada.numero_venta }}</h3>
                        <button @click="ventaSeleccionada = null" class="modal-close">✕</button>
                    </div>

                    <!-- Total Display -->
                    <div style="background-color: var(--gray-100); padding: 1rem; border-radius: 0.375rem; margin-bottom: 1.5rem;">
                        <div style="font-size: 0.875rem; color: var(--gray-600); margin-bottom: 0.5rem;">Total a distribuir:</div>
                        <div style="font-size: 1.5rem; font-weight: 700; color: var(--primary);">{{ formatoMoneda(ventaSeleccionada.total) }}</div>
                    </div>

                    <!-- Payment Methods -->
                    <div style="margin-bottom: 1.5rem;">
                        <div v-for="(pago, index) in pagosTemporal" :key="index" style="margin-bottom: 1rem;">
                            <div style="display: grid; grid-template-columns: 1fr 1fr auto; gap: 0.75rem; align-items: end;">
                                <!-- Method Select -->
                                <div>
                                    <label style="display: block; font-size: 0.875rem; font-weight: 600; margin-bottom: 0.5rem;">Método</label>
                                    <select v-model="pago.metodo_pago" style="width: 100%; padding: 0.5rem; border: 1px solid var(--gray-300); border-radius: 0.375rem; font-size: 0.875rem;">
                                        <option value="efectivo">💵 Efectivo</option>
                                        <option value="tarjeta">💳 Tarjeta</option>
                                        <option value="transferencia">🏦 Transferencia</option>
                                    </select>
                                </div>
                                
                                <!-- Amount Input -->
                                <div>
                                    <label style="display: block; font-size: 0.875rem; font-weight: 600; margin-bottom: 0.5rem;">Monto</label>
                                    <input v-model.number="pago.monto" type="number" step="0.01" min="0" placeholder="0.00" style="width: 100%; padding: 0.5rem; border: 1px solid var(--gray-300); border-radius: 0.375rem; font-size: 0.875rem;">
                                </div>

                                <!-- Delete Button -->
                                <button v-if="pagosTemporal.length > 1" @click="pagosTemporal.splice(index, 1)" style="padding: 0.5rem 0.75rem; background-color: var(--danger); color: white; border: none; border-radius: 0.375rem; cursor: pointer; font-size: 0.875rem; font-weight: 600;">
                                    🗑️
                                </button>
                            </div>
                        </div>

                        <!-- Add Another Method Button -->
                        <button @click="agregarPagoMas" style="width: 100%; padding: 0.75rem; background-color: var(--gray-200); color: var(--gray-700); border: 1px solid var(--gray-300); border-radius: 0.375rem; cursor: pointer; font-size: 0.875rem; font-weight: 600; margin-bottom: 1rem;">
                            + Agregar otro método
                        </button>
                    </div>

                    <!-- Summary Box -->
                    <div style="background-color: var(--gray-100); padding: 1rem; border-radius: 0.375rem; margin-bottom: 1.5rem;">
                        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.75rem;">
                            <span>Total registrado:</span>
                            <span style="font-weight: 700;">{{ formatoMoneda(calcularTotalPagos()) }}</span>
                        </div>
                        <div v-if="calcularTotalPagos() === parseFloat(ventaSeleccionada.total)" style="display: flex; justify-content: space-between; align-items: center; padding: 0.75rem; background-color: #d4edda; border: 1px solid #c3e6cb; border-radius: 0.375rem; color: #155724; font-size: 0.875rem; font-weight: 600;">
                            <span>✓ Los montos coinciden perfectamente</span>
                        </div>
                        <div v-else style="display: flex; justify-content: space-between; align-items: center; padding: 0.75rem; background-color: #fff3cd; border: 1px solid #ffeeba; border-radius: 0.375rem; color: #856404; font-size: 0.875rem; font-weight: 600;">
                            <span>⚠️ Diferencia:</span>
                            <span>{{ formatoMoneda(Math.abs(calcularTotalPagos() - parseFloat(ventaSeleccionada.total))) }}</span>
                        </div>
                    </div>

                    <!-- Action Buttons -->
                    <div style="display: flex; gap: 0.5rem;">
                        <button @click="ventaSeleccionada = null" class="btn btn-secondary" style="flex: 1;">Cancelar</button>
                        <button v-if="$root.puede('ventas', 'editar_pagos')" @click="guardarPagosMixtos" class="btn btn-success" style="flex: 1;" :disabled="calcularTotalPagos() !== parseFloat(ventaSeleccionada.total)">
                            ✓ Guardar Pagos
                        </button>
                    </div>
                </div>
            </div>
        </div>
    `,
    props: ['apiUrl', 'token', 'userRole'],
    data() {
        return {
            edicion:null, productosEdicion:[], busquedaEdicion:'', errorEdicion:'', guardandoEdicion:false,
            ventas: [],
            totales: { efectivo: 0, tarjeta: 0, transferencia: 0, total: 0 },
            loading: true,
            error: '',
            ventaSeleccionada: null,
            pagosTemporal: []
        };
    },
    computed:{totalEdicion(){return (this.edicion?.detalles||[]).reduce((s,d)=>s+Math.round(Number(d.precio_unitario||0)*100)*Number(d.cantidad||0),0)/100;}},
    methods: {
        opcionesEdicion(d){const q=this.busquedaEdicion.toLocaleLowerCase().trim();const rows=this.productosEdicion.filter(p=>p.id===d.producto_id||!q||(p.codigo+' '+p.nombre).toLocaleLowerCase().includes(q));if(!rows.some(p=>p.id===d.producto_id))rows.unshift({id:d.producto_id,nombre:d.producto_nombre,codigo:'Actual'});return rows;},
        cerrarEdicion(){if(!this.guardandoEdicion)this.edicion=null;},
        async abrirEdicion(venta){this.error='';this.errorEdicion='';this.busquedaEdicion='';try{const config={headers:{Authorization:'Bearer '+this.token}};const r=await axios.get('/api/ventas/'+venta.id+'/edicion',config);this.productosEdicion=r.data.bloqueo?[]:(await axios.get('/api/ventas/edicion/productos',config)).data;this.edicion={...r.data.venta,id:venta.id,numero:venta.numero_venta,version:r.data.version,bloqueo:r.data.bloqueo,historial:r.data.historial,motivo:''};}catch(e){this.error=e.response?.data?.error||'No se pudo abrir la venta.';}},
        async guardarEdicion(){if(this.guardandoEdicion)return;this.guardandoEdicion=true;this.errorEdicion='';try{await axios.put('/api/ventas/'+this.edicion.id+'/edicion',this.edicion,{headers:{Authorization:'Bearer '+this.token}});this.edicion=null;this.cargarVentasDelDia();}catch(e){this.errorEdicion=e.response?.data?.error||'No se pudo corregir la venta.';}finally{this.guardandoEdicion=false;}},
        cargarVentasDelDia() {
            this.loading = true;
            this.error = '';
            try {
                axios.get(`${window.location.origin}/api/ventas/del-dia/resumen`, {
                    headers: { 'Authorization': `Bearer ${this.token}` }
                })
                .then(response => {
                    this.ventas = response.data.ventas;
                    this.totales = response.data.totales;
                })
                .catch(err => {
                    console.error('Error cargando ventas:', err);
                    this.error = err.response?.data?.error || 'Error cargando ventas del día';
                })
                .finally(() => {
                    this.loading = false;
                });
            } catch (err) {
                this.error = 'Error al procesar la solicitud';
                this.loading = false;
            }
        },
        formatoMoneda(valor) {
            return new Intl.NumberFormat('es-AR', {
                style: 'currency',
                currency: 'ARS'
            }).format(valor || 0);
        },
        formatoHora(fecha) {
            return new Date(fecha).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
        },
        capitalizarPalabra(palabra) {
            return palabra.charAt(0).toUpperCase() + palabra.slice(1);
        },
        ventaPagosEditables(venta) {
            // Mostrar opción si hay un solo pago o si es pago mixto sin detalles
            return !venta.bloqueo_edicion && venta.pagos && venta.pagos.length === 1;
        },
        mostrarFormularioPago(venta) {
            this.ventaSeleccionada = venta;
            this.pagosTemporal = [
                { metodo_pago: venta.pagos[0].metodo_pago, monto: venta.pagos[0].monto }
            ];
        },
        agregarPagoMas() {
            this.pagosTemporal.push({ metodo_pago: 'efectivo', monto: 0 });
        },
        calcularTotalPagos() {
            return this.pagosTemporal.reduce((sum, pago) => sum + (pago.monto || 0), 0);
        },
        guardarPagosMixtos() {
            if (this.calcularTotalPagos() !== parseFloat(this.ventaSeleccionada.total)) {
                alert('El total de pagos no coincide con el total de la venta');
                return;
            }
            
            // Llamar al endpoint para guardar
            axios.post(
                `${window.location.origin}/api/ventas/${this.ventaSeleccionada.id}/pagos`,
                {
                    pagos: this.pagosTemporal.map(p => ({
                        metodo_pago: p.metodo_pago,
                        monto: p.monto
                    }))
                },
                { headers: { 'Authorization': `Bearer ${this.token}` } }
            )
            .then(response => {
                alert('Pagos actualizados correctamente');
                this.ventaSeleccionada = null;
                this.cargarVentasDelDia();
            })
            .catch(err => {
                console.error('Error guardando pagos:', err);
                alert(err.response?.data?.error || 'Error al guardar los pagos');
            });
        }
    },
    mounted() {
        console.log('VentasDelDiaView mounted - token:', !!this.token);
        if (this.token) {
            console.log('VentasDelDiaView: Cargando datos...');
            this.cargarVentasDelDia();
        }
    },
    watch: {
        token(newToken) {
            if (newToken) {
                console.log('VentasDelDiaView: token cambió, recargando...');
                this.cargarVentasDelDia();
            }
        }
    }
};

// ============= COMPONENTE: CIERRE DE CAJA (Empleado) =============
const DetalleTurnoCaja = {
    props: ['cierre'],
    template: `
        <div class="cash-close-detail">
            <div class="cash-close-payments">
                <span><strong>Ventas del turno:</strong> {{ moneda(cierre.total_ventas) }}</span>
                <span><strong>Efectivo de ventas:</strong> {{ moneda(cierre.total_efectivo) }}</span>
                <span><strong>Tarjeta:</strong> {{ moneda(cierre.total_tarjeta) }}</span>
                <span><strong>Transferencia:</strong> {{ moneda(cierre.total_transferencia) }}</span>
                <span><strong>Egresos:</strong> {{ moneda(cierre.egreso) }}</span>
                <span><strong>Reembolsos en efectivo:</strong> {{ moneda(cierre.reembolsos_efectivo) }}</span>
                <span><strong>Efectivo neto del turno:</strong> {{ moneda(cierre.efectivo_del_turno) }}</span>
                <span><strong>Efectivo recibido de turnos anteriores:</strong> {{ moneda(cierre.efectivo_inicial) }}</span>
                <span><strong>Efectivo esperado acumulado:</strong> {{ moneda(cierre.efectivo_esperado) }}</span>
                <span v-if="cierre.efectivo_reportado !== null"><strong>Efectivo reportado {{ cierre.reporte_acumulado ? 'acumulado' : 'del turno' }}:</strong> {{ moneda(cierre.efectivo_reportado) }}</span>
                <span v-if="cierre.diferencia !== null"><strong>Diferencia:</strong> {{ moneda(cierre.diferencia) }}</span>
            </div>
            <p v-for="(egreso, i) in cierre.egresos" :key="i"><strong>{{ moneda(egreso.monto) }}</strong> · {{ egreso.concepto }} <span v-if="egreso.comprobante"> · Referencia: {{ egreso.comprobante }}</span></p>
            <div v-if="cierre.productos && cierre.productos.length" class="table-responsive">
                <table class="table"><thead><tr><th>Producto</th><th>Unidades</th><th>Ingresos brutos</th></tr></thead>
                    <tbody><tr v-for="producto in cierre.productos" :key="producto.producto_id"><td>{{ producto.producto }} · {{ producto.codigo }}</td><td>{{ producto.unidades }}</td><td>{{ moneda(producto.ingresos_brutos) }}</td></tr></tbody>
                </table>
            </div>
            <p v-else class="cash-register-help">Sin productos vendidos en este turno.</p>
            <p v-if="cierre.observaciones"><strong>Observaciones:</strong> {{ cierre.observaciones }}</p>
        </div>
    `,
    methods: {
        moneda(valor) { return new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(Number(valor) || 0); }
    }
};

const CierreCajaView = {
    components: { 'detalle-turno-caja': DetalleTurnoCaja },
    template: `
        <div class="card">
            <div class="card-header bg-success text-white">
                <h5 class="mb-0">Cierre de Caja</h5>
            </div>
            <div class="card-body">
                <!-- Spinner -->
                <div v-if="loading" class="text-center py-5">
                    <div class="spinner-border text-success" role="status">
                        <span class="visually-hidden">Cargando...</span>
                    </div>
                </div>

                <!-- Errores -->
                <div v-if="error && !loading" class="alert alert-danger alert-dismissible fade show" role="alert">
                    {{ error }}
                    <button type="button" class="btn-close" @click="error = ''" aria-label="Close"></button>
                </div>

                <section v-if="!loading && cierre && cierre.cierres_editables_dia_anterior?.length && !editandoCierre" class="cash-shift-history">
                    <h3>Cierres de ayer que aún puedes corregir</h3>
                    <div v-for="anterior in cierre.cierres_editables_dia_anterior" :key="anterior.id" class="cash-close-card cash-shift-summary">
                        <strong>{{ anterior.fecha }} · {{ formatoHora(anterior.closed_at) }}</strong>
                        <button v-if="$root.puede('cierre-caja', 'corregir')" type="button" class="btn btn-secondary btn-sm" @click="abrirEdicionCierre(anterior)">Editar cierre · hasta {{ formatoHora(anterior.editable_hasta) }}</button>
                    </div>
                </section>
                <section v-if="!loading && cierre && cierre.cierres_anteriores && cierre.cierres_anteriores.length" class="cash-shift-history" aria-label="Cierres anteriores de la sucursal">
                    <h3>Cierres anteriores del día · {{ cierre.sucursal_nombre }}</h3>
                    <p class="cash-register-help">{{ cierre.fecha }} · Fecha y horarios de Ciudad de México. Incluye todos los cajeros de esta sucursal.</p>
                    <details v-for="anterior in cierre.cierres_anteriores" :key="anterior.id" class="cash-close-card">
                        <summary class="cash-shift-summary">
                            <strong>Turno {{ anterior.numero_turno }} · {{ anterior.empleado_nombre }}</strong>
                            <span>{{ formatoHora(anterior.closed_at || anterior.created_at) }} · Reportado: {{ formatoMoneda(anterior.efectivo_reportado) }}</span>
                            <span class="cash-register-help">Ver desglose</span>
                        </summary>
                        <detalle-turno-caja :cierre="anterior"></detalle-turno-caja>
                        <button v-if="(anterior.puede_corregir && !editandoCierre) && ($root.puede('cierre-caja', 'corregir'))" type="button" class="btn btn-secondary btn-sm" @click="abrirEdicionCierre(anterior)">Editar cierre · hasta {{ formatoHora(anterior.editable_hasta) }}</button>
                    </details>
                </section>
                <h3 v-if="!loading && cierre">Turno {{ cierre.numero_turno || 1 }} · {{ cierre.empleado_nombre }}</h3>
                <!-- Resumen de efectivo -->
                <div v-if="!loading && cierre" class="row mb-4">
                    <div class="col-md-6">
                        <div class="card bg-light">
                            <div class="card-body">
                                <h6 class="card-title">Efectivo esperado acumulado del día</h6>
                                <div class="cash-shift-equation">
                                    <p v-if="!cierre.cierres_anteriores?.length && cierre.efectivo_inicial"><strong>Efectivo recibido de turnos anteriores: {{ formatoMoneda(cierre.efectivo_inicial) }}</strong></p>
                                    <p v-for="anterior in (cierre.reporte_acumulado === false ? [] : cierre.cierres_anteriores || [])" :key="anterior.id">
                                        {{ anterior.numero_turno === 1 ? 'Efectivo del primer turno' : '+ Aportación del turno ' + anterior.numero_turno }}: <strong>{{ formatoMoneda(anterior.aportacion_reportada) }}</strong>
                                    </p>
                                    <p>{{ cierre.cierres_anteriores && cierre.cierres_anteriores.length ? '+ Efectivo neto de este turno' : 'Efectivo neto de este turno' }}: <strong>{{ formatoMoneda(efectivoTurno) }}</strong></p>
                                    <p class="cash-register-help">Los turnos anteriores usan el efectivo reportado, descontando el saldo que ya habían recibido.</p>
                                </div>
                                <strong>Total:</strong>
                                <p class="h4 text-success">{{ formatoMoneda(efectivoEsperado) }}</p>
                            </div>
                        </div>
                    </div>
                    <div class="col-md-6">
                        <div class="card bg-light">
                            <div class="card-body">
                                <h6 class="card-title">Efectivo Reportado</h6>
                                <p class="h4" :class="cierre.efectivo_reportado !== null ? 'text-primary' : 'text-muted'">
                                    {{ cierre.efectivo_reportado !== null ? formatoMoneda(cierre.efectivo_reportado) : 'Sin reportar' }}
                                </p>
                            </div>
                        </div>
                    </div>
                </div>

                <!-- Diferencia -->
                <div v-if="!loading && cierre && cierre.estado === 'cerrado'" class="alert" :class="cierre.diferencia === 0 ? 'alert-success' : 'alert-warning'">
                    <strong>Diferencia:</strong> {{ formatoMoneda(cierre.diferencia) }}
                    <p v-if="cierre.diferencia > 0" class="mb-0 mt-2">✅ Hay dinero extra</p>
                    <p v-else-if="cierre.diferencia < 0" class="mb-0 mt-2">⚠️ Falta dinero</p>
                    <p v-else class="mb-0 mt-2">✓ Cuadra perfecto</p>
                </div>

                <section v-if="!loading && cierre" class="cash-sales-summary" aria-label="Total de ventas del cierre">
                    <div>
                        <h3>Total de ventas de este turno</h3>
                        <strong class="cash-sales-total">{{ formatoMoneda(cierre.total_ventas) }}</strong>
                        <p>Incluye efectivo, tarjeta, transferencia y pagos mixtos.</p>
                    </div>
                    <div v-if="cierre.cierres_anteriores && cierre.cierres_anteriores.length">
                        <h3>Total de ventas del día hasta este cierre</h3>
                        <strong class="cash-sales-total">{{ formatoMoneda(totalVentasDia) }}</strong>
                        <p>Suma los turnos anteriores de la sucursal y este turno.</p>
                    </div>
                    <p class="cash-register-help">Los pagos mixtos se incluyen una sola vez y se distribuyen por método de pago. Los totales son netos de devoluciones; los egresos no reducen las ventas.</p>
                </section>
                <!-- Resumen de otros pagos -->
                <div v-if="!loading && cierre" class="row mb-4">
                    <div class="col-md-4">
                        <div class="card text-center">
                            <div class="card-body">
                                <h6 class="card-title">Tarjeta de este turno</h6>
                                <p class="h5 text-info">{{ formatoMoneda(cierre.total_tarjeta) }}</p>
                            </div>
                        </div>
                    </div>
                    <div class="col-md-4">
                        <div class="card text-center">
                            <div class="card-body">
                                <h6 class="card-title">Transferencia de este turno</h6>
                                <p class="h5 text-warning">{{ formatoMoneda(cierre.total_transferencia) }}</p>
                            </div>
                        </div>
                    </div>
                    <div class="col-md-4">
                        <div class="card text-center">
                            <div class="card-body">
                                <h6 class="card-title">Efectivo de ventas de este turno</h6>
                                <p class="h5 text-primary">{{ formatoMoneda(cierre.total_efectivo) }}</p>
                            </div>
                        </div>
                    </div>
                </div>

                <details v-if="!loading && cierre" class="cash-close-card">
                    <summary class="cash-shift-summary"><strong>Ver desglose de este turno</strong></summary>
                    <detalle-turno-caja :cierre="detalleTurnoActual"></detalle-turno-caja>
                </details>
                <p v-if="cierre && cierre.reembolsos_efectivo > 0" class="alert alert-info"><strong>Reembolsos en efectivo:</strong> {{ formatoMoneda(cierre.reembolsos_efectivo) }}. Ya descontados del efectivo esperado; no los agregues como egresos.</p>
                <!-- Formulario de cierre -->
                <div v-if="!loading && cierre && cierre.estado === 'abierto'" class="border-top pt-4 cash-register-form">
                    <h6 class="mb-4" style="font-weight: 700; color: var(--primary);">Registrar Cierre de Caja</h6>
                    <p class="cash-register-help">Reporta todo el efectivo que hay en caja: el recibido de los turnos anteriores más el de este turno. Las ventas, reembolsos y egresos de este turno se muestran por separado.</p>
                    <div class="row">
                        <div class="col-md-6 mb-4">
                            <label class="form-label" style="font-weight: 600; margin-bottom: 0.75rem; display: block;">Efectivo Reportado Acumulado *</label>
                            <input 
                                v-model.number="formulario.efectivo_reportado" 
                                type="number" 
                                class="form-control" 
                                step="0.01" 
                                min="0"
                                placeholder="0.00"
                            >
                        </div>
                        <div class="col-md-6 mb-4">
                            <label class="form-label" style="font-weight: 600; margin-bottom: 0.75rem; display: block;">Observaciones</label>
                            <input 
                                v-model="formulario.observaciones" 
                                type="text" 
                                class="form-control"
                                placeholder="(opcional)"
                            >
                        </div>
                    </div>
                    <section class="cash-expenses" aria-label="Egresos de caja">
                        <h6>Egresos (opcional)</h6>
                        <p class="cash-register-help">Agrega cada salida por separado. Se descuenta del efectivo esperado, sin cambiar el total de ventas.</p>
                        <div v-for="(egreso, index) in formulario.egresos" :key="index" class="cash-expense-row">
                            <div><label class="form-label" :for="'formulario-monto-' + index">Importe *</label>
                                <input :id="'formulario-monto-' + index" v-model.number="egreso.monto" type="number" min="0.01" step="0.01" class="form-control" placeholder="0.00"></div>
                            <div><label class="form-label" :for="'formulario-concepto-' + index">Concepto *</label>
                                <textarea :id="'formulario-concepto-' + index" v-model="egreso.concepto" rows="2" class="form-control" placeholder="Ej.: Pago de sueldo"></textarea></div>
                            <div><label class="form-label" :for="'formulario-comprobante-' + index">Referencia de comprobante (opcional)</label>
                                <input :id="'formulario-comprobante-' + index" v-model="egreso.comprobante" class="form-control" maxlength="500" placeholder="Folio o referencia"></div>
                            <button type="button" class="btn btn-secondary btn-sm" @click="formulario.egresos.splice(index, 1)" :aria-label="'Quitar egreso ' + (index + 1)">Quitar</button>
                        </div>
                        <button type="button" class="btn btn-secondary btn-sm" @click="formulario.egresos.push({ monto: '', concepto: '', comprobante: '' })">+ Agregar egreso</button>
                        <p style="margin-top: 1rem;"><strong>Total de egresos: {{ formatoMoneda(totalEgresos(formulario)) }}</strong></p>
                    </section>
                    <button v-if="$root.puede('cierre-caja', 'cerrar')"
                        @click="guardarCierre" 
                        class="btn btn-success"
                        style="padding: 0.75rem 2rem; font-weight: 600; border-radius: 0.5rem; transition: all 0.3s ease;"
                        :disabled="guardandoCierre || formulario.efectivo_reportado === null || formulario.efectivo_reportado === ''"
                    >
                        ✓ Cerrar Caja
                    </button>
                </div>

                <!-- Estado cerrado -->
                <div v-if="!loading && cierre && cierre.estado === 'cerrado'" class="alert alert-info">
                    <div class="d-flex justify-content-between align-items-start">
                        <div>
                            <strong>✓ Caja Cerrada</strong> - Cierre realizado a las {{ formatoHora(cierre.closed_at || cierre.created_at) }}
                            <div v-if="cierre.egreso > 0"><strong>Total de egresos:</strong> {{ formatoMoneda(cierre.egreso) }}
                                <p v-for="(e, i) in cierre.egresos" :key="i">{{ formatoMoneda(e.monto) }} · {{ e.concepto }} <span v-if="e.comprobante">(Referencia: {{ e.comprobante }})</span></p>
                            </div>
                            <p v-if="cierre.observaciones" class="mb-0 mt-2"><strong>Notas:</strong> {{ cierre.observaciones }}</p>
                        </div>
                        <button 
                            @click="abrirEdicionCierre()"
                            class="btn btn-sm btn-warning"
                            v-if="(!editandoCierre && cierre.puede_corregir) && ($root.puede('cierre-caja', 'corregir'))"
                        >
                            ✏️ Editar
                        </button>
                    </div>

                    <p class="cash-register-help" v-if="cierre.puede_corregir">Puedes corregir este cierre hasta las {{ formatoHora(cierre.editable_hasta) }} (CDMX). El plazo es de una hora desde la confirmación original.</p>
                    <p class="cash-register-help" v-else>El plazo para modificar este cierre terminó. Solo se permiten cambios durante la primera hora.</p>
                    <div v-if="!editandoCierre" style="margin-top: 1.5rem;">
                        <p class="cash-register-help">Puedes realizar otro cierre hoy. Sus movimientos empezarán desde cero y conservará el efectivo reportado acumulado de la sucursal.</p>
                        <button v-if="$root.puede('cierre-caja', 'cerrar')" type="button" class="btn btn-primary" @click="iniciarOtroCierre" :disabled="iniciandoCierre || guardandoCierre">{{ iniciandoCierre ? 'Preparando…' : '+ Iniciar otro cierre de caja' }}</button>
                    </div>

                    <!-- Modo edición para correcciones -->
                    <div v-if="editandoCierre" class="mt-4 border-top pt-4 cash-register-form" style="background: var(--gray-50); padding: 1.5rem; border-radius: 0.5rem;">
                        <h6 style="font-weight: 700; margin-bottom: 1.5rem; color: var(--primary);">Corregir Efectivo Reportado</h6>
                        <div class="row mb-4">
                            <div class="col-md-6 mb-3">
                                <label class="form-label" style="font-weight: 600; margin-bottom: 0.75rem; display: block;">Efectivo Reportado (Actual: {{ formatoMoneda(cierre.efectivo_reportado) }})</label>
                                <input 
                                    v-model.number="formularioEdicion.efectivo_reportado" 
                                    type="number" 
                                    class="form-control" 
                                    step="0.01" 
                                    min="0"
                                >
                            </div>
                            <div class="col-md-6 mb-3">
                                <label class="form-label" style="font-weight: 600; margin-bottom: 0.75rem; display: block;">Observaciones</label>
                                <input 
                                    v-model="formularioEdicion.observaciones" 
                                    type="text" 
                                    class="form-control"
                                    placeholder="Ej: Corrección de error anterior"
                                >
                            </div>
                        </div>
                        <section class="cash-expenses" aria-label="Egresos de caja">
                        <h6>Egresos (opcional)</h6>
                        <p class="cash-register-help">Agrega cada salida por separado. Se descuenta del efectivo esperado, sin cambiar el total de ventas.</p>
                        <div v-for="(egreso, index) in formularioEdicion.egresos" :key="index" class="cash-expense-row">
                            <div><label class="form-label" :for="'formularioEdicion-monto-' + index">Importe *</label>
                                <input :id="'formularioEdicion-monto-' + index" v-model.number="egreso.monto" type="number" min="0.01" step="0.01" class="form-control" placeholder="0.00"></div>
                            <div><label class="form-label" :for="'formularioEdicion-concepto-' + index">Concepto *</label>
                                <textarea :id="'formularioEdicion-concepto-' + index" v-model="egreso.concepto" rows="2" class="form-control" placeholder="Ej.: Pago de sueldo"></textarea></div>
                            <div><label class="form-label" :for="'formularioEdicion-comprobante-' + index">Referencia de comprobante (opcional)</label>
                                <input :id="'formularioEdicion-comprobante-' + index" v-model="egreso.comprobante" class="form-control" maxlength="500" placeholder="Folio o referencia"></div>
                            <button type="button" class="btn btn-secondary btn-sm" @click="formularioEdicion.egresos.splice(index, 1)" :aria-label="'Quitar egreso ' + (index + 1)">Quitar</button>
                        </div>
                        <button type="button" class="btn btn-secondary btn-sm" @click="formularioEdicion.egresos.push({ monto: '', concepto: '', comprobante: '' })">+ Agregar egreso</button>
                        <p style="margin-top: 1rem;"><strong>Total de egresos: {{ formatoMoneda(totalEgresos(formularioEdicion)) }}</strong></p>
                    </section>
                    <button v-if="$root.puede('cierre-caja', 'corregir')"
                            @click="guardarCorreccion" :disabled="guardandoCierre"
                            class="btn btn-primary btn-sm me-2"
                            style="padding: 0.5rem 1.5rem; font-weight: 600; border-radius: 0.375rem;"
                        >
                            💾 Guardar Corrección
                        </button>
                        <button 
                            @click="cancelarEdicion" 
                            class="btn btn-secondary btn-sm"
                            style="padding: 0.5rem 1.5rem; font-weight: 600; border-radius: 0.375rem;"
                        >
                            Cancelar
                        </button>
                    </div>
                </div>
            </div>
        </div>
    `,
    props: ['apiUrl', 'token', 'userRole'],
    data() {
        return {
            cierre: null,
            iniciandoCierre: false,
            guardandoCierre: false,
            loading: true,
            error: '',
            editandoCierre: false,
            cierreAntesDeEdicion: null,
            formulario: {
                efectivo_reportado: null,
                egresos: [],
                observaciones: ''
            },
            formularioEdicion: {
                efectivo_reportado: null,
                egresos: [],
                observaciones: ''
            }
        };
    },
    computed: {
        totalVentasDia() {
            const cierres = [...(this.cierre?.cierres_anteriores || []), this.cierre];
            return cierres.reduce((centavos, cierre) => centavos + Math.round(Number(cierre?.total_ventas || 0) * 100), 0) / 100;
        },
        detalleTurnoActual() {
            if (!this.cierre) return null;
            const form = this.editandoCierre ? this.formularioEdicion : this.cierre.estado === 'abierto' ? this.formulario : null;
            return { ...this.cierre, egresos: form ? form.egresos : this.cierre.egresos,
                egreso: form ? this.totalEgresos(form) : this.cierre.egreso,
                efectivo_del_turno: this.efectivoTurno, efectivo_esperado: this.efectivoEsperado };
        },
        efectivoTurno() {
            const egreso = this.editandoCierre ? this.totalEgresos(this.formularioEdicion)
                : this.cierre?.estado === 'abierto' ? this.totalEgresos(this.formulario) : this.cierre?.egreso;
            return Number(this.cierre?.total_efectivo || 0) - Number(egreso || 0) - Number(this.cierre?.reembolsos_efectivo || 0);
        },
        efectivoEsperado() {
            return Number(this.cierre?.efectivo_inicial || 0) + this.efectivoTurno;
        }
    },
    methods: {
        async iniciarOtroCierre() {
            if (this.iniciandoCierre || this.guardandoCierre) return;
            this.iniciandoCierre = true;
            this.error = '';
            try {
                const response = await axios.post('/api/ventas/cierre-caja/nuevo', {}, { headers: { Authorization: `Bearer ${this.token}` } });
                this.cierre = response.data.cierre;
                this.editandoCierre = false;
                this.formulario = { efectivo_reportado: null, egresos: [], observaciones: '' };
                this.formularioEdicion = { efectivo_reportado: null, egresos: [], observaciones: '' };
            } catch (err) { this.error = err.response?.data?.error || 'No se pudo iniciar otro cierre'; }
            finally { this.iniciandoCierre = false; }
        },
        totalEgresos(formulario) {
            return formulario.egresos.reduce((total, e) => total + Number(e.monto || 0), 0);
        },
        validarEgreso(formulario) {
            if (formulario.egresos.some(e => !Number.isFinite(Number(e.monto)) || Number(e.monto) <= 0 || !e.concepto.trim())) {
                this.error = 'Cada egreso necesita un importe mayor a cero y un concepto';
                return false;
            }
            this.error = '';
            return true;
        },
        cargarCierreCaja() {
            this.loading = true;
            this.error = '';
            try {
                axios.get(`${window.location.origin}/api/ventas/cierre-caja/hoy`, {
                    headers: { 'Authorization': `Bearer ${this.token}` }
                })
                .then(response => {
                    this.cierre = response.data;
                    this.formulario.efectivo_reportado = null;
                    this.formulario.observaciones = '';
                    this.formulario.egresos = [];
                })
                .catch(err => {
                    console.error('Error cargando cierre:', err);
                    this.error = err.response?.data?.error || 'Error cargando cierre de caja';
                })
                .finally(() => {
                    this.loading = false;
                });
            } catch (err) {
                this.error = 'Error al procesar la solicitud';
                this.loading = false;
            }
        },
        guardarCierre() {
            if (this.guardandoCierre || this.iniciandoCierre) return;
            if (!this.validarEgreso(this.formulario)) return;
            if (this.formulario.efectivo_reportado === null) {
                alert('Debes reportar el efectivo');
                return;
            }
            
            this.guardandoCierre = true;
            axios.post(
                `${window.location.origin}/api/ventas/cierre-caja`,
                {
                    cierre_id: this.cierre.id,
                    efectivo_reportado: this.formulario.efectivo_reportado,
                    egresos: this.formulario.egresos,
                    observaciones: this.formulario.observaciones
                },
                { headers: { 'Authorization': `Bearer ${this.token}` } }
            )
            .then(response => {
                this.cierre = response.data.cierre;
                alert('Caja cerrada exitosamente');
            })
            .catch(err => {
                console.error('Error cerrando caja:', err);
                this.error = err.response?.data?.error || 'Error al cerrar caja';
            }).finally(() => { this.guardandoCierre = false; });
        },
        formatoMoneda(valor) {
            return new Intl.NumberFormat('es-MX', {
                style: 'currency',
                currency: 'MXN'
            }).format(valor || 0);
        },
        formatoHora(fecha) {
            const conZona = /(?:Z|[+-]\d{2}:\d{2})$/.test(fecha) ? fecha : fecha + '-06:00';
            return new Date(conZona).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Mexico_City' });
        },
        abrirEdicionCierre(cierre = this.cierre) {
            if (!cierre?.puede_corregir) return;
            this.cierreAntesDeEdicion = this.cierre;
            this.cierre = cierre;
            this.editandoCierre = true;
            this.formularioEdicion.egresos = (this.cierre.egresos || []).map(e => ({ ...e }));
            this.formularioEdicion.efectivo_reportado = this.cierre.efectivo_reportado;
            this.formularioEdicion.observaciones = this.cierre.observaciones || '';
        },
        cancelarEdicion() {
            if (this.cierreAntesDeEdicion) this.cierre = this.cierreAntesDeEdicion;
            this.cierreAntesDeEdicion = null;
            this.editandoCierre = false;
            this.formularioEdicion.efectivo_reportado = null;
            this.formularioEdicion.observaciones = '';
        },
        guardarCorreccion() {
            if (this.guardandoCierre || this.iniciandoCierre) return;
            if (!this.validarEgreso(this.formularioEdicion)) return;
            if (this.formularioEdicion.efectivo_reportado === null) {
                alert('Debes ingresar el efectivo reportado');
                return;
            }
            
            this.guardandoCierre = true;
            axios.post(
                `${window.location.origin}/api/ventas/cierre-caja/corregir`,
                {
                    cierre_id: this.cierre.id,
                    efectivo_reportado: this.formularioEdicion.efectivo_reportado,
                    egresos: this.formularioEdicion.egresos,
                    observaciones: this.formularioEdicion.observaciones
                },
                { headers: { 'Authorization': `Bearer ${this.token}` } }
            )
            .then(response => {
                this.cierre = response.data.cierre;
                this.editandoCierre = false;
                this.cierreAntesDeEdicion = null;
                this.cargarCierreCaja();
                alert('Corrección guardada exitosamente');
            })
            .catch(err => {
                console.error('Error guardando corrección:', err);
                this.error = err.response?.data?.error || 'Error al guardar la corrección';
            }).finally(() => { this.guardandoCierre = false; });
        }
    },
    mounted() {
        console.log('CierreCajaView mounted - token:', !!this.token);
        if (this.token) {
            console.log('CierreCajaView: Cargando datos...');
            this.cargarCierreCaja();
        }
    },
    watch: {
        token(newToken) {
            if (newToken) {
                console.log('CierreCajaView: token cambió, recargando...');
                this.cargarCierreCaja();
            }
        }
    }
};

// ============= COMPONENTE: REPORTES DE VENTAS (Admin) =============
const ReportesVentasView = {
    template: `
        <div class="card">
            <div class="card-header bg-info text-white">
                <h5 class="mb-0">{{ modo === 'cierres' ? 'Cierres de caja' : 'Ventas y gráficas' }}</h5>
            </div>
            <div class="card-body">
                <!-- Filtros mejorados y responsivos -->
                <div class="filtros-container reportes-filtros">
                    <h6 class="reportes-filtros-titulo">Filtros de búsqueda</h6>
                    <div class="reportes-filtros-grid">
                        <!-- Fecha Inicio -->
                        <div class="reportes-filtro">
                            <label :for="'reporte-' + (modo || 'general') + '-desde'" class="form-label">Desde</label>
                            <input 
                                :id="'reporte-' + (modo || 'general') + '-desde'" v-model="filtros.fecha_inicio"
                                type="date" 
                                class="form-control form-control-fecha"
                                @input="filtros.mes = ''"
                            >
                        </div>
                        <!-- Fecha Fin -->
                        <div class="reportes-filtro">
                            <label :for="'reporte-' + (modo || 'general') + '-hasta'" class="form-label">Hasta</label>
                            <input 
                                :id="'reporte-' + (modo || 'general') + '-hasta'" v-model="filtros.fecha_fin"
                                type="date" 
                                class="form-control form-control-fecha"
                                @input="filtros.mes = ''"
                            >
                        </div>
                        <!-- Mes completo -->
                        <div class="reportes-filtro">
                            <label :for="'reporte-' + (modo || 'general') + '-mes'" class="form-label">Mes completo</label>
                            <input :id="'reporte-' + (modo || 'general') + '-mes'" v-model="filtros.mes" type="month" class="form-control form-control-fecha" @change="aplicarMes">
                        </div>
                        <!-- Tipo Reporte -->
                        <div v-if="!modo" class="reportes-filtro">
                            <label :for="'reporte-' + (modo || 'general') + '-tipo'" class="form-label">Tipo de Reporte</label>
                            <select :id="'reporte-' + (modo || 'general') + '-tipo'" v-model="tipoReporte" class="form-select form-control-fecha">
                                <option value="ventas">Ventas por Día</option>
                                <option value="cierres">Cierres de Caja</option>
                            </select>
                        </div>
                        <!-- Sucursal -->
                        <div class="reportes-filtro">
                            <label :for="'reporte-' + (modo || 'general') + '-sucursal'" class="form-label">Sucursal</label>
                            <select :id="'reporte-' + (modo || 'general') + '-sucursal'" v-model="filtros.sucursal_id" class="form-select form-control-fecha">
                                <option value="">Todas las sucursales</option>
                                <option v-for="sucursal in sucursales" :key="sucursal.id" :value="sucursal.id">
                                    {{ sucursal.nombre }}
                                </option>
                            </select>
                        </div>
                        <!-- Botón -->
                        <div class="reportes-filtros-accion">
                            <button 
                                @click="cargarReporte" 
                                class="btn btn-primary w-100"
                                :disabled="loading"
                            >
                                <span v-if="!loading">🔄 Generar</span>
                                <span v-else>
                                    <span class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>
                                    Cargando...
                                </span>
                            </button>
                        </div>
                    </div>
                </div>

                <!-- Errores -->
                <div v-if="error" class="alert alert-danger alert-dismissible fade show" role="alert">
                    {{ error }}
                    <button type="button" class="btn-close" @click="error = ''" aria-label="Close"></button>
                </div>

                <!-- Spinner -->
                <div v-if="loading" class="text-center py-5">
                    <div class="spinner-border text-info" role="status">
                        <span class="visually-hidden">Cargando...</span>
                    </div>
                </div>

                <!-- Dashboard analítico -->
                <section v-if="tipoReporte === 'ventas'" class="mt-4" aria-labelledby="dashboard-ventas-titulo">
                    <div class="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
                        <div>
                            <h5 id="dashboard-ventas-titulo" class="mb-1">Dashboard de ventas</h5>
                            <small v-if="dashboardData" class="text-muted">
                                {{ dashboardData.periodo.fecha_inicio }} al {{ dashboardData.periodo.fecha_fin }}
                                <span v-if="filtros.sucursal_id">· {{ nombreSucursalSeleccionada }}</span>
                            </small>
                        </div>
                        <button class="btn btn-outline-primary" type="button" @click="exportarDashboardHtml" :disabled="!dashboardData || dashboardLoading">
                            ⇩ Descargar reporte HTML
                        </button>
                    </div>

                    <div v-if="dashboardLoading" class="text-center py-4">
                        <span class="spinner-border spinner-border-sm text-info" role="status"></span>
                        <span class="ms-2">Calculando indicadores...</span>
                    </div>
                    <div v-else-if="dashboardError" class="alert alert-danger">{{ dashboardError }}</div>

                    <div v-if="dashboardData" class="dashboard-content">
                        <div class="row g-3 mb-4">
                            <div class="col-12 col-sm-6 col-xl-3">
                                <div class="p-3 border rounded h-100">
                                    <small class="text-muted">Ventas netas</small>
                                    <div class="h4 mb-1">{{ formatoMonedaDashboard(dashboardData.resumen.total_ventas) }}</div>
                                    <small :class="claseVariacion(dashboardData.comparacion.variacion_porcentual.total_ventas)">
                                        {{ textoVariacion(dashboardData.comparacion.variacion_porcentual.total_ventas) }} vs. periodo anterior
                                    </small>
                                </div>
                            </div>
                            <div class="col-12 col-sm-6 col-xl-3">
                                <div class="p-3 border rounded h-100">
                                    <small class="text-muted">Transacciones</small>
                                    <div class="h4 mb-1">{{ dashboardData.resumen.cantidad_ventas }}</div>
                                    <small :class="claseVariacion(dashboardData.comparacion.variacion_porcentual.cantidad_ventas)">
                                        {{ textoVariacion(dashboardData.comparacion.variacion_porcentual.cantidad_ventas) }} vs. periodo anterior
                                    </small>
                                </div>
                            </div>
                            <div class="col-12 col-sm-6 col-xl-3">
                                <div class="p-3 border rounded h-100">
                                    <small class="text-muted">Ticket promedio</small>
                                    <div class="h4 mb-1">{{ formatoMonedaDashboard(dashboardData.resumen.promedio_venta) }}</div>
                                    <small :class="claseVariacion(dashboardData.comparacion.variacion_porcentual.promedio_venta)">
                                        {{ textoVariacion(dashboardData.comparacion.variacion_porcentual.promedio_venta) }} vs. periodo anterior
                                    </small>
                                </div>
                            </div>
                            <div class="col-12 col-sm-6 col-xl-3">
                                <div class="p-3 border rounded h-100">
                                    <small class="text-muted">Sucursal líder</small>
                                    <div class="h5 mb-1">{{ dashboardData.ventas_por_sucursal[0]?.sucursal || 'Sin ventas' }}</div>
                                    <small class="text-muted">{{ dashboardData.ventas_por_sucursal[0] ? formatoMonedaDashboard(dashboardData.ventas_por_sucursal[0].total_ventas) : 'Sin datos en el periodo' }}</small>
                                </div>
                            </div>
                        </div>

                        <div class="row g-3 mb-4">
                            <div class="col-12 col-xl-8">
                                <section class="p-3 rounded-3 h-100" style="background: #0b1722; border: 1px solid #203442; color: #edf6f7;">
                                    <div class="d-flex justify-content-between align-items-start mb-2">
                                        <div><small style="color: #61d9cb;">01 / TENDENCIA</small><h6 class="mt-1 mb-0">Ventas por {{ dashboardData.granularidad === 'dia' ? 'día' : 'mes' }}</h6></div>
                                        <small style="color: #8ca5b2;">MXN</small>
                                    </div>
                                    <div style="height: 290px; position: relative;"><canvas ref="dashboardChartVentas" aria-label="Gráfica de ventas por periodo"></canvas></div>
                                </section>
                            </div>
                            <div class="col-12 col-xl-4">
                                <section class="p-3 rounded-3 h-100" style="background: #0b1722; border: 1px solid #203442; color: #edf6f7;">
                                    <div class="mb-2"><small style="color: #61d9cb;">02 / RED COMERCIAL</small><h6 class="mt-1 mb-0">Ventas por sucursal</h6></div>
                                    <div style="height: 290px; position: relative;"><canvas ref="dashboardChartSucursales" aria-label="Gráfica comparativa de sucursales"></canvas></div>
                                </section>
                            </div>
                            <div class="col-12 col-xl-5">
                                <section class="p-3 rounded-3 h-100" style="background: #0b1722; border: 1px solid #203442; color: #edf6f7;">
                                    <div class="mb-2"><small style="color: #f2bd70;">03 / MIX DE PRODUCTO</small><h6 class="mt-1 mb-0">Productos líderes por unidades</h6></div>
                                    <div style="height: 310px; position: relative;"><canvas ref="dashboardChartProductos" aria-label="Gráfica de productos más vendidos"></canvas></div>
                                </section>
                            </div>
                            <div class="col-12 col-xl-7">
                                <section class="p-3 rounded-3 h-100" style="background: #0b1722; border: 1px solid #203442; color: #edf6f7;">
                                    <div class="mb-2"><small style="color: #ef8f79;">04 / COMPARATIVO</small><h6 class="mt-1 mb-0">Productos líderes por sucursal</h6></div>
                                    <div style="height: 310px; position: relative;"><canvas ref="dashboardChartProductosSucursal" aria-label="Gráfica de productos por sucursal"></canvas></div>
                                </section>
                            </div>
                        </div>

                        <div class="row g-4 mb-4">
                            <div class="col-12 col-xl-5">
                                <h6>Productos más vendidos</h6>
                                <div class="table-responsive">
                                    <table class="table table-sm align-middle">
                                        <thead><tr><th>Producto</th><th>Unidades</th><th>Ingresos brutos</th></tr></thead>
                                        <tbody>
                                            <tr v-for="producto in dashboardData.productos_mas_vendidos" :key="producto.producto_id">
                                                <td>{{ producto.producto }}<small class="d-block text-muted">{{ producto.codigo }}</small></td>
                                                <td>{{ producto.unidades }}</td>
                                                <td>{{ formatoMonedaDashboard(producto.ingresos_brutos) }}</td>
                                            </tr>
                                            <tr v-if="!dashboardData.productos_mas_vendidos.length"><td colspan="3" class="text-muted">Sin productos vendidos.</td></tr>
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                            <div class="col-12 col-xl-7">
                                <h6>Productos más vendidos por sucursal</h6>
                                <div v-for="grupo in dashboardData.productos_por_sucursal" :key="grupo.sucursal_id" class="mb-3">
                                    <strong>{{ grupo.sucursal }}</strong>
                                    <div class="table-responsive">
                                        <table class="table table-sm mb-2">
                                            <thead><tr><th>Producto</th><th>Unidades</th><th>Ingresos brutos</th></tr></thead>
                                            <tbody>
                                                <tr v-for="producto in grupo.productos" :key="producto.producto_id">
                                                    <td>{{ producto.producto }}</td><td>{{ producto.unidades }}</td><td>{{ formatoMonedaDashboard(producto.ingresos_brutos) }}</td>
                                                </tr>
                                                <tr v-if="!grupo.productos.length"><td colspan="3" class="text-muted">Sin productos vendidos.</td></tr>
                                            </tbody>
                                        </table>
                                    </div>
                                </div>
                                <p v-if="!dashboardData.productos_por_sucursal.length" class="text-muted">Sin productos vendidos por sucursal.</p>
                            </div>
                        </div>

                        <p class="small text-muted">{{ dashboardData.nota_productos }}</p>

                    </div>
                </section>

                <!-- Reporte de Ventas -->
                <div v-if="!loading && tipoReporte === 'ventas' && totales" class="mt-4">
                    <h6 class="mb-3">Totales de Ventas</h6>
                    <div class="row mb-4">
                        <div class="col-md-3">
                            <div class="card text-center">
                                <div class="card-body">
                                    <h6 class="card-title">Total General</h6>
                                    <p class="h5 text-primary">{{ formatoMoneda(totales.total) }}</p>
                                </div>
                            </div>
                        </div>
                        <div class="col-md-3">
                            <div class="card text-center">
                                <div class="card-body">
                                    <h6 class="card-title">Efectivo</h6>
                                    <p class="h5 text-success">{{ formatoMoneda(totales.efectivo) }}</p>
                                </div>
                            </div>
                        </div>
                        <div class="col-md-3">
                            <div class="card text-center">
                                <div class="card-body">
                                    <h6 class="card-title">Tarjeta</h6>
                                    <p class="h5 text-info">{{ formatoMoneda(totales.tarjeta) }}</p>
                                </div>
                            </div>
                        </div>
                        <div class="col-md-3">
                            <div class="card text-center">
                                <div class="card-body">
                                    <h6 class="card-title">Transferencia</h6>
                                    <p class="h5 text-warning">{{ formatoMoneda(totales.transferencia) }}</p>
                                </div>
                            </div>
                        </div>
                    </div>

                    <!-- Gráficas -->
                    <div class="row mb-4">
                        <div class="col-lg-6 mb-3">
                            <div class="card">
                                <div class="card-body">
                                    <h6 class="card-title">📈 Ventas por Día</h6>
                                    <canvas ref="chartVentasPorDia" style="max-height: 300px;"></canvas>
                                </div>
                            </div>
                        </div>
                        <div class="col-lg-6 mb-3">
                            <div class="card">
                                <div class="card-body">
                                    <h6 class="card-title">💳 Métodos de Pago</h6>
                                    <canvas ref="chartMetodosPago" style="max-height: 300px;"></canvas>
                                </div>
                            </div>
                        </div>
                    </div>

                    <h6 class="mb-3">Detalles de Ventas ({{ ventas.length }} ventas)</h6>
                    <div class="table-responsive">
                        <table class="table table-striped">
                            <thead class="table-dark">
                                <tr>
                                    <th>Venta #</th>
                                    <th>Fecha/Hora</th>
                                    <th>Sucursal</th>
                                    <th>Cajero</th>
                                    <th>Métodos de Pago</th>
                                    <th>Notas</th>
                                    <th>Total</th>
                                </tr>
                            </thead>
                            <tbody>
                                <tr v-for="venta in ventasPaginadas" :key="venta.id">
                                    <td><small>{{ venta.numero_venta }}</small></td>
                                    <td><small>{{ formatoFecha(venta.created_at) }}</small></td>
                                    <td><small>{{ venta.sucursal_nombre }}</small></td>
                                    <td><small>{{ venta.cajero_nombre }}</small></td>
                                    <td>
                                        <small>
                                            <div v-for="pago in venta.pagos" :key="pago.id">
                                                <span class="badge bg-secondary">
                                                    {{ capitalizarPalabra(pago.metodo_pago) }}: {{ formatoMoneda(pago.monto) }}
                                                </span>
                                            </div>
                                        </small>
                                    </td>
                                    <td>
                                        <small>
                                            <span v-if="venta.observaciones" class="badge bg-warning text-dark" :title="venta.observaciones">
                                                📝 {{ venta.observaciones.substring(0, 20) }}{{ venta.observaciones.length > 20 ? '...' : '' }}
                                            </span>
                                            <span v-else class="text-muted">-</span>
                                        </small>
                                    </td>
                                    <td><small><strong>{{ formatoMoneda(venta.total) }}</strong></small></td>
                                </tr>
                            </tbody>
                        </table>
                    </div>
                    <div class="d-flex flex-wrap justify-content-between align-items-center gap-3 mt-3">
                        <div class="d-flex flex-wrap align-items-center gap-2">
                            <label for="ventas-detalle-tamano-pagina" class="form-label mb-0 small">Filas por página</label>
                            <select id="ventas-detalle-tamano-pagina" v-model.number="ventasPorPagina" @change="paginaVentas = 1" class="form-select form-select-sm" style="width: auto; min-width: 76px;">
                                <option :value="5">5</option>
                                <option :value="10">10</option>
                                <option :value="15">15</option>
                                <option :value="20">20</option>
                                <option :value="25">25</option>
                            </select>
                            <small class="text-muted">Mostrando {{ rangoInicioVentas }}–{{ rangoFinVentas }} de {{ ventas.length }}</small>
                        </div>
                        <nav aria-label="Paginación de ventas">
                            <div class="d-flex align-items-center gap-2">
                                <button type="button" class="btn btn-sm btn-outline-secondary" @click="paginaVentas = Math.max(1, paginaVentas - 1)" :disabled="paginaVentas <= 1">Anterior</button>
                                <small class="text-muted">{{ paginaVentas }} / {{ totalPaginasVentas }}</small>
                                <button type="button" class="btn btn-sm btn-outline-secondary" @click="paginaVentas = Math.min(totalPaginasVentas, paginaVentas + 1)" :disabled="paginaVentas >= totalPaginasVentas">Siguiente</button>
                            </div>
                        </nav>
                    </div>
                </div>

                <!-- Reporte de Cierres -->
                <div v-if="!loading && tipoReporte === 'cierres' && cierres" class="mt-4">
                    <h6 class="mb-3">Cierres de Caja ({{ cierres.length }} cierres)</h6>
                    <div class="table-responsive">
                        <table class="table table-striped">
                            <thead class="table-dark">
                                <tr>
                                    <th>Fecha</th>
                                    <th>Empleado</th>
                                    <th>Sucursal</th>
                                    <th>Total Ventas</th>
                                    <th>Egreso</th>
                                    <th>Concepto del egreso</th>
                                    <th>Reembolsos en efectivo</th>
                                    <th>Efectivo esperado</th>
                                    <th>Efectivo de ventas</th>
                                    <th>Tarjeta</th>
                                    <th>Transferencia</th>
                                    <th>Diferencia</th>
                                    <th>Notas</th>
                                    <th>Estado</th>
                                </tr>
                            </thead>
                            <tbody>
                                <tr v-for="cierre in cierres" :key="cierre.id">
                                    <td><small>{{ cierre.fecha }}</small></td>
                                    <td><small>{{ cierre.empleado_nombre }}</small></td>
                                    <td><small>{{ cierre.sucursal_nombre }}</small></td>
                                    <td><small>{{ formatoMoneda(cierre.total_ventas) }}</small></td>
                                    <td>{{ formatoMoneda(cierre.egreso) }}</td>
                                    <td style="white-space: pre-wrap; overflow-wrap: anywhere;"><div v-for="(e, i) in cierre.egresos" :key="i">{{ formatoMoneda(e.monto) }} · {{ e.concepto }}<small v-if="e.comprobante"> · {{ e.comprobante }}</small></div><span v-if="!cierre.egresos?.length">—</span></td>
                                    <td>{{ formatoMoneda(cierre.reembolsos_efectivo) }}</td>
                                    <td>{{ formatoMoneda(cierre.efectivo_esperado) }}</td>
                                    <td><small>{{ formatoMoneda(cierre.total_efectivo) }}</small></td>
                                    <td><small>{{ formatoMoneda(cierre.total_tarjeta) }}</small></td>
                                    <td><small>{{ formatoMoneda(cierre.total_transferencia) }}</small></td>
                                    <td>
                                        <small>
                                            <span v-if="cierre.diferencia !== null" :class="cierre.diferencia === 0 ? 'text-success fw-bold' : 'text-warning fw-bold'">
                                                {{ formatoMoneda(cierre.diferencia) }}
                                            </span>
                                            <span v-else class="text-muted">-</span>
                                        </small>
                                    </td>
                                    <td>
                                        <small>
                                            <span v-if="cierre.observaciones" class="badge bg-info text-dark" :title="cierre.observaciones">
                                                📝 {{ cierre.observaciones.substring(0, 20) }}{{ cierre.observaciones.length > 20 ? '...' : '' }}
                                            </span>
                                            <span v-else class="text-muted">-</span>
                                        </small>
                                    </td>
                                    <td>
                                        <small>
                                            <span v-if="cierre.estado === 'cerrado'" class="badge bg-success">Cerrado</span>
                                            <span v-else class="badge bg-warning">Abierto</span>
                                        </small>
                                    </td>
                                </tr>
                            </tbody>
                        </table>
                    </div>
                </div>

                <!-- Mensaje si no hay datos -->
                <div v-if="!loading && ventas.length === 0 && tipoReporte === 'ventas'" class="alert alert-info">
                    No hay ventas en el rango de fechas seleccionado.
                </div>
                <div v-if="!loading && cierres.length === 0 && tipoReporte === 'cierres'" class="alert alert-info">
                    No hay cierres de caja en el rango de fechas seleccionado.
                </div>
            </div>
        </div>
    `,
    props: ['apiUrl', 'token', 'userRole', 'modo'],
    data() {
        return {
            tipoReporte: this.modo || 'ventas',
            filtros: {
                fecha_inicio: '',
                fecha_fin: '',
                sucursal_id: '',
                mes: ''
            },
            sucursales: [],
            ventas: [],
            ventasPorPagina: 5,
            paginaVentas: 1,
            cierres: [],
            totales: null,
            loading: false,
            error: '',
            dashboardData: null,
            dashboardLoading: false,
            dashboardError: '',
            dashboardChartInstances: [],
            chartVentasInstance: null,
            chartPagoInstance: null
        };
    },
    computed: {
        ventasPaginadas() {
            const inicio = (this.paginaVentas - 1) * this.ventasPorPagina;
            return this.ventas.slice(inicio, inicio + this.ventasPorPagina);
        },
        totalPaginasVentas() {
            return Math.max(1, Math.ceil(this.ventas.length / this.ventasPorPagina));
        },
        rangoInicioVentas() {
            return this.ventas.length ? (this.paginaVentas - 1) * this.ventasPorPagina + 1 : 0;
        },
        rangoFinVentas() {
            return Math.min(this.paginaVentas * this.ventasPorPagina, this.ventas.length);
        }
    },
    methods: {
        aplicarMes() {
            if (!this.filtros.mes) return;
            const [año, mes] = this.filtros.mes.split('-').map(Number);
            const mesTexto = String(mes).padStart(2, '0');
            const ultimoDia = new Date(año, mes, 0).getDate();
            this.filtros.fecha_inicio = `${año}-${mesTexto}-01`;
            this.filtros.fecha_fin = `${año}-${mesTexto}-${String(ultimoDia).padStart(2, '0')}`;
        },
        cargarSucursales() {
            axios.get(`${window.location.origin}/api/admin/sucursales-publico`, {
                headers: { 'Authorization': `Bearer ${this.token}` }
            })
            .then(response => {
                this.sucursales = Array.isArray(response.data) ? response.data : [];
            })
            .catch(err => {
                console.error('Error cargando sucursales:', err);
            });
        },
        cargarReporte() {
            if (!this.filtros.fecha_inicio || !this.filtros.fecha_fin) {
                this.error = 'Debes seleccionar ambas fechas';
                return;
            }
            
            this.loading = true;
            this.error = '';
            
            if (this.tipoReporte === 'ventas') {
                this.cargarDashboard();
                this.cargarReporteVentas();
            } else {
                this.cargarReporteCierres();
            }
        },
        cargarDashboard() {
            this.dashboardLoading = true;
            this.dashboardError = '';
            this.destruirGraficasDashboard();
            this.dashboardData = null;
            axios.get(`${window.location.origin}/api/reportes/dashboard-ventas`, {
                params: {
                    fecha_inicio: this.filtros.fecha_inicio,
                    fecha_fin: this.filtros.fecha_fin,
                    sucursal_id: this.filtros.sucursal_id || undefined
                },
                headers: { 'Authorization': `Bearer ${this.token}` }
            })
            .then(response => {
                this.dashboardData = response.data;
                this.$nextTick(() => this.generarGraficasDashboard());
            })
            .catch(err => {
                this.dashboardError = err.response?.data?.error || 'Error cargando el dashboard';
            })
            .finally(() => {
                this.dashboardLoading = false;
            });
        },
        destruirGraficasDashboard() {
            this.dashboardChartInstances.forEach(chart => chart.destroy());
            this.dashboardChartInstances = [];
        },
        generarGraficasDashboard() {
            if (!this.dashboardData || typeof Chart === 'undefined') return;
            const refs = this.$refs;
            if (!refs.dashboardChartVentas || !refs.dashboardChartSucursales || !refs.dashboardChartProductos || !refs.dashboardChartProductosSucursal) return;

            this.destruirGraficasDashboard();
            const dashboard = this.dashboardData;
            const colores = ['#52decf', '#88d498', '#f2bd70', '#ef8f79', '#71b7ec', '#b6c87b', '#e8a5bd', '#9ac8d8'];
            const ticks = { color: '#9db1bd', font: { family: 'Avenir Next, sans-serif', size: 10 } };
            const grid = { color: 'rgba(147, 174, 188, 0.12)' };
            const ventasTiempo = dashboard.ventas_en_el_tiempo || [];
            const labelsTiempo = ventasTiempo.length ? ventasTiempo.map(punto => punto.periodo) : ['Sin datos'];
            const valoresTiempo = ventasTiempo.length ? ventasTiempo.map(punto => punto.total) : [0];
            this.dashboardChartInstances.push(new Chart(refs.dashboardChartVentas, {
                type: 'line',
                data: {
                    labels: labelsTiempo,
                    datasets: [{
                        label: 'Ventas netas',
                        data: valoresTiempo,
                        borderColor: colores[0],
                        backgroundColor: 'rgba(82, 222, 207, 0.12)',
                        borderWidth: 2.5,
                        fill: true,
                        tension: 0.32,
                        pointRadius: ventasTiempo.length > 45 ? 0 : 3,
                        pointHoverRadius: 5
                    }]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    animation: { duration: 0 },
                    interaction: { intersect: false, mode: 'index' },
                    plugins: { legend: { display: false }, tooltip: { callbacks: { label: context => this.formatoMonedaDashboard(context.parsed.y) } } },
                    scales: {
                        x: { grid: { display: false }, ticks: { ...ticks, maxTicksLimit: 10, maxRotation: 0 } },
                        y: { beginAtZero: true, grid, ticks: { ...ticks, callback: value => this.formatoMonedaCompacta(value) } }
                    }
                }
            }));

            const sucursales = dashboard.ventas_por_sucursal || [];
            this.dashboardChartInstances.push(new Chart(refs.dashboardChartSucursales, {
                type: 'bar',
                data: {
                    labels: sucursales.length ? sucursales.map(sucursal => sucursal.sucursal) : ['Sin ventas'],
                    datasets: [{
                        label: 'Ventas netas',
                        data: sucursales.length ? sucursales.map(sucursal => sucursal.total_ventas) : [0],
                        backgroundColor: sucursales.map((_, index) => colores[index % colores.length]),
                        borderRadius: 4,
                        borderSkipped: false
                    }]
                },
                options: {
                    indexAxis: 'y',
                    responsive: true,
                    maintainAspectRatio: false,
                    animation: { duration: 0 },
                    plugins: { legend: { display: false }, tooltip: { callbacks: { label: context => this.formatoMonedaDashboard(context.parsed.x) } } },
                    scales: {
                        x: { beginAtZero: true, grid, ticks: { ...ticks, callback: value => this.formatoMonedaCompacta(value) } },
                        y: { grid: { display: false }, ticks }
                    }
                }
            }));

            const productos = dashboard.productos_mas_vendidos || [];
            this.dashboardChartInstances.push(new Chart(refs.dashboardChartProductos, {
                type: 'bar',
                data: {
                    labels: productos.length ? productos.slice(0, 8).map(producto => producto.producto) : ['Sin ventas'],
                    datasets: [{
                        label: 'Unidades',
                        data: productos.length ? productos.slice(0, 8).map(producto => producto.unidades) : [0],
                        backgroundColor: 'rgba(242, 189, 112, 0.86)',
                        borderRadius: 4,
                        borderSkipped: false
                    }]
                },
                options: {
                    indexAxis: 'y',
                    responsive: true,
                    maintainAspectRatio: false,
                    animation: { duration: 0 },
                    plugins: { legend: { display: false } },
                    scales: {
                        x: { beginAtZero: true, grid, ticks },
                        y: { grid: { display: false }, ticks }
                    }
                }
            }));

            const productosPorSucursal = (dashboard.productos_por_sucursal || []).slice(0, 8);
            const clavesProducto = [...new Map(productosPorSucursal.flatMap(grupo => grupo.productos || []).map(producto => [producto.producto_id, producto])).values()].slice(0, 8);
            const hayProductos = clavesProducto.length > 0;
            this.dashboardChartInstances.push(new Chart(refs.dashboardChartProductosSucursal, {
                type: 'bar',
                data: {
                    labels: hayProductos ? clavesProducto.map(producto => producto.producto) : ['Sin productos'],
                    datasets: productosPorSucursal.length && hayProductos
                        ? productosPorSucursal.map((grupo, index) => ({
                            label: grupo.sucursal,
                            data: clavesProducto.map(producto => (grupo.productos || []).find(item => item.producto_id === producto.producto_id)?.unidades || 0),
                            backgroundColor: colores[index % colores.length],
                            borderRadius: 3,
                            borderSkipped: false
                        }))
                        : [{ label: 'Unidades', data: [0], backgroundColor: colores[0], borderRadius: 3 }]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    animation: { duration: 0 },
                    interaction: { intersect: false, mode: 'index' },
                    plugins: { legend: { display: productosPorSucursal.length > 1, position: 'bottom', labels: { color: '#b5c6ce', boxWidth: 9, padding: 14 } } },
                    scales: {
                        x: { grid: { display: false }, ticks: { ...ticks, maxRotation: 25, minRotation: 0 } },
                        y: { beginAtZero: true, grid, ticks }
                    }
                }
            }));
        },
        exportarDashboardHtml() {
            const dashboard = this.dashboardData;
            if (!dashboard) return;

            const escaparHtml = valor => String(valor ?? '').replace(/[&<>"']/g, caracter => ({
                '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
            })[caracter]);
            const canvasRefs = [
                ['dashboardChartVentas', 'Tendencia de ventas'],
                ['dashboardChartSucursales', 'Ventas por sucursal'],
                ['dashboardChartProductos', 'Productos líderes por unidades'],
                ['dashboardChartProductosSucursal', 'Productos líderes por sucursal']
            ];
            const graficas = {};
            for (const [ref, alt] of canvasRefs) {
                const canvas = this.$refs[ref];
                if (!canvas) {
                    this.dashboardError = 'Espera a que terminen de dibujarse las gráficas e inténtalo de nuevo.';
                    return;
                }
                graficas[ref] = `<img class="chart-image" src="${canvas.toDataURL('image/png')}" alt="${escaparHtml(alt)}">`;
            }

            const sucursal = this.sucursales.find(item => item.id === this.filtros.sucursal_id);
            const nombreFiltro = sucursal ? sucursal.nombre : 'Todas las sucursales';
            const periodo = dashboard.periodo.fecha_inicio + ' — ' + dashboard.periodo.fecha_fin;
            const variacionVentas = this.textoVariacion(dashboard.comparacion.variacion_porcentual.total_ventas);
            const variacionTransacciones = this.textoVariacion(dashboard.comparacion.variacion_porcentual.cantidad_ventas);
            const variacionTicket = this.textoVariacion(dashboard.comparacion.variacion_porcentual.promedio_venta);
            const sucursalLider = dashboard.ventas_por_sucursal[0];
            const sucursalRows = dashboard.ventas_por_sucursal.map((item, index) =>
                '<tr><td>' + (index + 1) + '</td><td>' + escaparHtml(item.sucursal) + '</td><td class="numeric">' + escaparHtml(this.formatoMonedaDashboard(item.total_ventas)) + '</td><td class="numeric">' + Number(item.cantidad_ventas || 0).toLocaleString('es-MX') + '</td><td class="numeric">' + escaparHtml(this.formatoMonedaDashboard(item.promedio_venta)) + '</td></tr>'
            ).join('') || '<tr><td colspan="5">Sin ventas registradas en el periodo.</td></tr>';
            const productosRows = dashboard.productos_mas_vendidos.map(producto =>
                '<tr><td>' + escaparHtml(producto.producto) + '</td><td>' + escaparHtml(producto.codigo) + '</td><td class="numeric">' + Number(producto.unidades || 0).toLocaleString('es-MX') + '</td><td class="numeric">' + escaparHtml(this.formatoMonedaDashboard(producto.ingresos_brutos)) + '</td></tr>'
            ).join('') || '<tr><td colspan="4">Sin productos vendidos en el periodo.</td></tr>';
            const productosSucursalHtml = dashboard.productos_por_sucursal.map(grupo => {
                const rows = grupo.productos.map(producto =>
                    '<tr><td>' + escaparHtml(producto.producto) + '</td><td>' + escaparHtml(producto.codigo) + '</td><td class="numeric">' + Number(producto.unidades || 0).toLocaleString('es-MX') + '</td><td class="numeric">' + escaparHtml(this.formatoMonedaDashboard(producto.ingresos_brutos)) + '</td></tr>'
                ).join('') || '<tr><td colspan="4">Sin productos vendidos.</td></tr>';
                return '<section class="branch-block"><h3>' + escaparHtml(grupo.sucursal) + '</h3><div class="table-wrap"><table><thead><tr><th>Producto</th><th>Código</th><th class="numeric">Unidades</th><th class="numeric">Ingresos brutos</th></tr></thead><tbody>' + rows + '</tbody></table></div></section>';
            }).join('') || '<p class="note">Sin productos vendidos por sucursal en este periodo.</p>';
            const html = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Informe ejecutivo de ventas · ${escaparHtml(periodo)}</title>
<style>
:root{color-scheme:dark;--ink:#edf5f4;--muted:#91a8b4;--base:#07131d;--panel:#0d1c28;--line:#203442;--mint:#52decf;--green:#88d498;--amber:#f2bd70;--coral:#ef8f79;--blue:#71b7ec}
*{box-sizing:border-box}body{margin:0;background-color:var(--base);background-image:linear-gradient(rgba(135,174,190,.035) 1px,transparent 1px),linear-gradient(90deg,rgba(135,174,190,.035) 1px,transparent 1px);background-size:32px 32px;color:var(--ink);font-family:'Avenir Next','Segoe UI',sans-serif;line-height:1.5}.report{max-width:1440px;margin:0 auto;padding:36px clamp(18px,4vw,56px) 52px}.topline{display:flex;justify-content:space-between;align-items:center;gap:16px;border-bottom:1px solid var(--line);padding-bottom:14px;color:var(--muted);font:600 11px 'SFMono-Regular',Consolas,monospace;letter-spacing:1.2px;text-transform:uppercase}.signal{color:var(--mint)}header{padding:30px 0 26px}h1{font-size:clamp(30px,4vw,48px);line-height:1.05;margin:0 0 12px;letter-spacing:0;font-weight:650}.subtitle{color:var(--muted);margin:0}.filters{display:flex;flex-wrap:wrap;gap:8px;margin-top:18px}.filter{border:1px solid var(--line);padding:7px 10px;border-radius:5px;color:#c2d1d6;font:12px 'SFMono-Regular',Consolas,monospace}.kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin:8px 0 24px}.kpi,.panel{background:rgba(13,28,40,.94);border:1px solid var(--line);border-radius:7px}.kpi{padding:17px 18px;border-top:2px solid var(--mint)}.kpi:nth-child(2){border-top-color:var(--blue)}.kpi:nth-child(3){border-top-color:var(--amber)}.kpi:nth-child(4){border-top-color:var(--coral)}.label{font:600 10px 'SFMono-Regular',Consolas,monospace;color:var(--muted);text-transform:uppercase;letter-spacing:.8px}.value{font-size:clamp(22px,2.5vw,32px);font-weight:650;margin:8px 0 5px;overflow-wrap:anywhere}.delta{font-size:12px;color:var(--muted)}.chart-grid{display:grid;grid-template-columns:1.65fr 1fr;gap:12px;margin-bottom:12px}.chart-grid.secondary{grid-template-columns:1fr 1.4fr}.panel{padding:17px;min-width:0}.panel-head{display:flex;justify-content:space-between;gap:12px;align-items:start;margin-bottom:12px}.eyebrow{color:var(--mint);font:600 10px 'SFMono-Regular',Consolas,monospace;letter-spacing:1px;text-transform:uppercase}.panel h2{font-size:16px;margin:4px 0 0;font-weight:600}.chart{height:300px;position:relative}.chart.tall{height:330px}.chart-image{display:block;width:100%;height:100%;object-fit:contain}.section-title{font-size:17px;margin:28px 0 12px}.table-wrap{overflow-x:auto;border:1px solid var(--line);border-radius:6px}table{width:100%;border-collapse:collapse;min-width:520px}th,td{text-align:left;padding:10px 12px;border-bottom:1px solid var(--line);font-size:12px}th{color:var(--muted);font:600 10px 'SFMono-Regular',Consolas,monospace;text-transform:uppercase;letter-spacing:.6px}td.numeric,th.numeric{text-align:right;font-variant-numeric:tabular-nums}.branch-block{margin:14px 0 20px}.branch-block h3{font-size:14px;margin:0 0 8px}.note{margin:18px 0;color:var(--muted);font-size:11px}.footer{border-top:1px solid var(--line);padding-top:14px;color:var(--muted);font:10px 'SFMono-Regular',Consolas,monospace;display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap}@media(max-width:850px){.kpis{grid-template-columns:repeat(2,minmax(0,1fr))}.chart-grid,.chart-grid.secondary{grid-template-columns:1fr}}@media(max-width:480px){.report{padding:22px 14px 32px}.kpis{gap:8px}.kpi{padding:13px}.value{font-size:21px}.chart{height:260px}.chart.tall{height:290px}}@media print{body{background:#fff;color:#15232c}.report{max-width:none;padding:0}.panel,.kpi{background:#fff;color:#15232c;break-inside:avoid}.label,.subtitle,.delta,.note,.footer{color:#52646f}.filter{color:#263942}.chart-grid,.chart-grid.secondary{break-inside:avoid}}
</style>
</head>
<body><main class="report">
<div class="topline"><span><span class="signal">POS / INTELLIGENCE</span> · INFORME DE DESEMPEÑO</span><span>GENERADO ${escaparHtml(new Date().toLocaleString('es-MX'))}</span></div>
<header><h1>Panorama de ventas</h1><p class="subtitle">Lectura ejecutiva del desempeño comercial, sucursales y productos.</p><div class="filters"><span class="filter">PERIODO · ${escaparHtml(periodo)}</span><span class="filter">FILTRO · ${escaparHtml(nombreFiltro)}</span><span class="filter">AGRUPACIÓN · ${dashboard.granularidad === 'dia' ? 'DIARIA' : 'MENSUAL'}</span></div></header>
<section class="kpis">
<article class="kpi"><div class="label">Ventas netas · MXN</div><div class="value">${escaparHtml(this.formatoMonedaDashboard(dashboard.resumen.total_ventas))}</div><div class="delta">${escaparHtml(variacionVentas)} vs. periodo anterior</div></article>
<article class="kpi"><div class="label">Transacciones</div><div class="value">${escaparHtml(dashboard.resumen.cantidad_ventas)}</div><div class="delta">${escaparHtml(variacionTransacciones)} vs. periodo anterior</div></article>
<article class="kpi"><div class="label">Ticket promedio</div><div class="value">${escaparHtml(this.formatoMonedaDashboard(dashboard.resumen.promedio_venta))}</div><div class="delta">${escaparHtml(variacionTicket)} vs. periodo anterior</div></article>
<article class="kpi"><div class="label">Sucursal líder</div><div class="value">${escaparHtml(sucursalLider ? sucursalLider.sucursal : 'Sin ventas')}</div><div class="delta">${escaparHtml(sucursalLider ? this.formatoMonedaDashboard(sucursalLider.total_ventas) : 'Sin actividad en el periodo')}</div></article>
</section>
<section class="chart-grid"><article class="panel"><div class="panel-head"><div><div class="eyebrow">01 / Tendencia</div><h2>Ventas por ${dashboard.granularidad === 'dia' ? 'día' : 'mes'}</h2></div><span class="label">MXN</span></div><div class="chart">${graficas.dashboardChartVentas}</div></article><article class="panel"><div class="panel-head"><div><div class="eyebrow">02 / Red comercial</div><h2>Ventas por sucursal</h2></div></div><div class="chart">${graficas.dashboardChartSucursales}</div></article></section>
<section class="chart-grid secondary"><article class="panel"><div class="panel-head"><div><div class="eyebrow" style="color:var(--amber)">03 / Mix de producto</div><h2>Productos líderes por unidades</h2></div></div><div class="chart tall">${graficas.dashboardChartProductos}</div></article><article class="panel"><div class="panel-head"><div><div class="eyebrow" style="color:var(--coral)">04 / Comparativo</div><h2>Productos líderes por sucursal</h2></div></div><div class="chart tall">${graficas.dashboardChartProductosSucursal}</div></article></section>
<h2 class="section-title">Productos más vendidos</h2><div class="table-wrap"><table><thead><tr><th>Producto</th><th>Código</th><th class="numeric">Unidades</th><th class="numeric">Ingresos brutos</th></tr></thead><tbody>${productosRows}</tbody></table></div>
<h2 class="section-title">Rendimiento por sucursal</h2><div class="table-wrap"><table><thead><tr><th>#</th><th>Sucursal</th><th class="numeric">Ventas</th><th class="numeric">Transacciones</th><th class="numeric">Ticket promedio</th></tr></thead><tbody>${sucursalRows}</tbody></table></div>
<h2 class="section-title">Productos por sucursal</h2><div>${productosSucursalHtml}</div>
<p class="note">${escaparHtml(dashboard.nota_productos || '')}</p><footer class="footer"><span>POS · ANALÍTICA COMERCIAL</span><span>Las gráficas usan datos del periodo seleccionado. Verifique cifras y criterios antes de decisiones comerciales.</span></footer>
</main>
</body></html>`;

            const archivo = new Blob([html], { type: 'text/html;charset=utf-8' });
            const url = URL.createObjectURL(archivo);
            const enlace = document.createElement('a');
            enlace.href = url;
            enlace.download = `reporte_ventas_${dashboard.periodo.fecha_inicio}_${dashboard.periodo.fecha_fin}.html`;
            document.body.appendChild(enlace);
            enlace.click();
            enlace.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        },
        formatoMonedaDashboard(valor) {
            return new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(valor || 0);
        },
        formatoMonedaCompacta(valor) {
            const numero = Number(valor) || 0;
            if (numero >= 1000000) return `$${(numero / 1000000).toFixed(1)} M`;
            if (numero >= 1000) return `$${(numero / 1000).toFixed(1)} mil`;
            return `$${numero.toFixed(0)}`;
        },
        alturaBarra(valor, valores) {
            const maximo = Math.max(...valores.map(item => item.total), 0);
            if (!maximo) return '0%';
            return `${Math.max(4, Number(valor) / maximo * 100)}%`;
        },
        anchoBarra(valor, valores) {
            const maximo = Math.max(...valores.map(item => item.total_ventas), 0);
            if (!maximo) return 0;
            return Math.max(1, Number(valor) / maximo * 100);
        },
        textoVariacion(valor) {
            if (valor === null || valor === undefined) return 'Sin base para comparar';
            return `${valor > 0 ? '+' : ''}${Number(valor).toFixed(1)}%`;
        },
        claseVariacion(valor) {
            if (valor === null || valor === undefined) return 'text-muted';
            return valor > 0 ? 'text-success' : valor < 0 ? 'text-danger' : 'text-muted';
        },
        etiquetaPeriodo(periodo, granularidad) {
            return granularidad === 'mes' ? periodo.slice(2) : periodo.slice(5);
        },
        cargarReporteVentas() {
            axios.get(`${window.location.origin}/api/ventas/reportes/por-fecha`, {
                params: {
                    fecha_inicio: this.filtros.fecha_inicio,
                    fecha_fin: this.filtros.fecha_fin,
                    sucursal_id: this.filtros.sucursal_id || undefined
                },
                headers: { 'Authorization': `Bearer ${this.token}` }
            })
            .then(response => {
                this.ventas = response.data.ventas;
                this.totales = response.data.totales;
                this.paginaVentas = 1;
                // Generar gráficas después de obtener datos con tiempo suficiente
                this.$nextTick(() => {
                    setTimeout(() => {
                        this.generarGraficasVentas();
                    }, 300);
                });
            })
            .catch(err => {
                console.error('Error:', err);
                this.error = err.response?.data?.error || 'Error cargando reporte';
            })
            .finally(() => {
                this.loading = false;
            });
        },
        generarGraficasVentas() {
            try {
                if (this.ventas.length === 0) return;

                // Verificar que los refs existen, si no reintentar
                if (!this.$refs.chartVentasPorDia || !this.$refs.chartMetodosPago) {
                    console.warn('Canvas refs aún no disponibles, reintentando...');
                    setTimeout(() => this.generarGraficasVentas(), 200);
                    return;
                }

                // Agrupar ventas por fecha
                const ventasPorFecha = {};
                const totalesPorMetodo = { efectivo: 0, tarjeta: 0, transferencia: 0 };

                this.ventas.forEach(venta => {
                    const fecha = new Date(venta.created_at).toLocaleDateString('es-AR');
                    ventasPorFecha[fecha] = (ventasPorFecha[fecha] || 0) + venta.total;

                    // Contar métodos de pago (con validación)
                    if (venta.pagos && Array.isArray(venta.pagos)) {
                        venta.pagos.forEach(pago => {
                            const metodo = (pago.metodo_pago || '').toLowerCase().trim();
                            if (metodo === 'efectivo') totalesPorMetodo.efectivo += pago.monto || 0;
                            else if (metodo === 'tarjeta') totalesPorMetodo.tarjeta += pago.monto || 0;
                            else if (metodo === 'transferencia') totalesPorMetodo.transferencia += pago.monto || 0;
                        });
                    }
                });

                // Gráfica 1: Ventas por Día
                const fechas = Object.keys(ventasPorFecha).sort();
                const montos = fechas.map(f => ventasPorFecha[f]);

                if (this.chartVentasInstance) this.chartVentasInstance.destroy();
                this.chartVentasInstance = new Chart(this.$refs.chartVentasPorDia, {
                    type: 'line',
                    data: {
                        labels: fechas,
                        datasets: [{
                            label: 'Ventas Diarias',
                            data: montos,
                            borderColor: '#2563eb',
                            backgroundColor: 'rgba(37, 99, 235, 0.1)',
                            borderWidth: 2,
                            fill: true,
                            tension: 0.4,
                            pointRadius: 5,
                            pointBackgroundColor: '#2563eb'
                        }]
                    },
                    options: {
                        responsive: true,
                        maintainAspectRatio: true,
                        plugins: {
                            legend: { display: true }
                        },
                        scales: {
                            y: {
                                beginAtZero: true,
                                ticks: {
                                    callback: function(value) {
                                        return '$' + value.toLocaleString('es-AR');
                                    }
                                }
                            }
                        }
                    }
                });

                // Gráfica 2: Métodos de Pago
                if (this.chartPagoInstance) this.chartPagoInstance.destroy();
                this.chartPagoInstance = new Chart(this.$refs.chartMetodosPago, {
                    type: 'doughnut',
                    data: {
                        labels: ['Efectivo', 'Tarjeta', 'Transferencia'],
                        datasets: [{
                            data: [totalesPorMetodo.efectivo, totalesPorMetodo.tarjeta, totalesPorMetodo.transferencia],
                            backgroundColor: ['#10b981', '#3b82f6', '#f59e0b']
                        }]
                    },
                    options: {
                        responsive: true,
                        maintainAspectRatio: true,
                        plugins: {
                            legend: { position: 'bottom' }
                        }
                    }
                });
                console.log('✓ Gráficas de ventas generadas correctamente');
            } catch (error) {
                console.error('Error generando gráficas:', error);
            }
        },
        cargarReporteCierres() {
            axios.get(`${window.location.origin}/api/ventas/reportes/cierres-caja`, {
                params: {
                    fecha_inicio: this.filtros.fecha_inicio,
                    fecha_fin: this.filtros.fecha_fin,
                    sucursal_id: this.filtros.sucursal_id || undefined
                },
                headers: { 'Authorization': `Bearer ${this.token}` }
            })
            .then(response => {
                this.cierres = response.data.cierres;
            })
            .catch(err => {
                console.error('Error:', err);
                this.error = err.response?.data?.error || 'Error cargando reporte';
            })
            .finally(() => {
                this.loading = false;
            });
        },
        formatoMoneda(valor) {
            return new Intl.NumberFormat('es-AR', {
                style: 'currency',
                currency: 'ARS'
            }).format(valor || 0);
        },
        formatoFecha(fecha) {
            return new Date(fecha).toLocaleString('es-AR', { 
                year: 'numeric', 
                month: '2-digit', 
                day: '2-digit',
                hour: '2-digit',
                minute: '2-digit'
            });
        },
        capitalizarPalabra(palabra) {
            return palabra.charAt(0).toUpperCase() + palabra.slice(1);
        }
    },
    mounted() {
        // Establecer fechas por defecto (hoy y hoy)
        const hoy = new Date().toISOString().split('T')[0];
        this.filtros.fecha_inicio = hoy;
        this.filtros.fecha_fin = hoy;
        this.cargarSucursales();
    }
};

const CierresCajaAdminView = {
    props: ['token'],
    template: `
        <section class="cash-close-view">
            <header class="cash-close-header">
                <div>
                    <div class="cash-close-eyebrow">Control financiero</div>
                    <h2>Cierres de Caja</h2>
                    <p>Consulta los cierres confirmados y revisa las ventas y productos incluidos.</p>
                </div>
                <button class="btn btn-primary cash-close-submit" type="button" @click="cargarCierres" :disabled="loading || !fechaInicio || !fechaFin">
                    <span v-if="loading" class="spinner-border spinner-border-sm me-2" role="status"></span>
                    {{ loading ? 'Consultando...' : 'Consultar cierres' }}
                </button>
            </header>

            <div class="cash-close-filters">
                <div class="cash-close-field">
                    <label for="cierres-fecha-inicio">Fecha desde</label>
                    <input id="cierres-fecha-inicio" v-model="fechaInicio" type="date">
                </div>
                <div class="cash-close-field">
                    <label for="cierres-fecha-fin">Fecha hasta</label>
                    <input id="cierres-fecha-fin" v-model="fechaFin" type="date">
                </div>
                <div class="cash-close-field">
                    <label for="cierres-sucursal">Sucursal</label>
                    <select id="cierres-sucursal" v-model="sucursalId">
                        <option value="">Todas las sucursales</option>
                        <option v-for="sucursal in sucursales" :key="sucursal.id" :value="sucursal.id">
                            {{ sucursal.nombre }}
                        </option>
                    </select>
                </div>
                <div class="cash-close-filter-note">
                    Puedes consultar todos los cierres o limitar el resultado a una sucursal.
                </div>
            </div>

            <div v-if="error" class="alert alert-danger" role="alert">{{ error }}</div>

            <div v-if="cierres.length" class="cash-close-summary">
                <div class="cash-close-summary-item">
                    <div class="cash-close-meta">Cierres confirmados</div>
                    <div class="cash-close-summary-value">{{ cierres.length }}</div>
                </div>
                <div class="cash-close-summary-item">
                    <div class="cash-close-meta">Transacciones</div>
                    <div class="cash-close-summary-value">{{ totalTransacciones }}</div>
                </div>
                <div class="cash-close-summary-item">
                    <div class="cash-close-meta">Total vendido</div>
                    <div class="cash-close-summary-value">{{ formatoMoneda(totalVendido) }}</div>
                </div>
            </div>

            <div v-if="!loading && consultado && !cierres.length" class="alert alert-info">
                No se encontraron cierres confirmados en el rango seleccionado.
            </div>

            <section v-for="grupo in cierresPorDia" :key="grupo.fecha" class="cash-close-day">
                <header class="cash-close-day-header">
                    <div><h3>{{ formatoFechaGrupo(grupo.fecha) }}</h3><p>{{ grupo.cierres.length }} {{ grupo.cierres.length === 1 ? 'cierre de caja' : 'cierres de caja' }}</p></div>
                    <div><span>Total neto vendido en los cierres del día</span><strong>{{ formatoMoneda(grupo.total) }}</strong></div>
                </header>
            <article v-for="cierre in grupo.cierres" :key="cierre.id" class="cash-close-card">
                <div class="cash-close-card-head">
                    <div class="cash-close-fact">
                        <div class="cash-close-meta">Fecha del cierre</div>
                        <strong>{{ formatoFechaCorta(cierre.fecha) }}</strong>
                    </div>
                    <div class="cash-close-fact">
                        <div class="cash-close-meta">Hora de confirmación</div>
                        <strong>{{ cierre.closed_at ? formatoHora(cierre.closed_at) : 'No registrada' }}</strong>
                    </div>
                    <div class="cash-close-fact">
                        <div class="cash-close-meta">Sucursal · empleado</div>
                        <strong>{{ cierre.sucursal_nombre }} · {{ cierre.empleado_nombre }}</strong>
                    </div>
                    <div class="cash-close-total">
                        <div class="cash-close-meta">{{ cierre.cantidad_ventas }} ventas</div>
                        <strong>{{ formatoMoneda(cierre.total_vendido) }}</strong>
                    </div>
                    <button class="btn btn-outline-primary btn-sm cash-close-expand" type="button" @click="alternarDetalle(cierre.id)" :aria-expanded="cierreExpandidoId === cierre.id">
                        {{ cierreExpandidoId === cierre.id ? 'Ocultar detalle' : 'Ver detalle' }}
                    </button>
                </div>

                <div v-if="cierreExpandidoId === cierre.id" class="cash-close-detail">
                    <div class="cash-close-payments">
                        <span><strong>Efectivo de ventas:</strong> {{ formatoMoneda(cierre.total_efectivo) }}</span>
                        <span><strong>Egreso:</strong> {{ formatoMoneda(cierre.egreso) }}</span>
                        <span style="white-space: pre-wrap; overflow-wrap: anywhere;"><strong>Concepto del egreso:</strong> {{ cierre.concepto_egreso || '—' }}</span>
                        <span><strong>Efectivo recibido de turnos anteriores:</strong> {{ formatoMoneda(cierre.efectivo_inicial) }}</span>
                        <span><strong>Efectivo neto de este turno:</strong> {{ formatoMoneda(cierre.efectivo_del_turno) }}</span>
                        <span><strong>Efectivo esperado:</strong> {{ formatoMoneda(cierre.efectivo_esperado) }}</span>
                        <span><strong>Efectivo reportado:</strong> {{ formatoMoneda(cierre.efectivo_reportado) }}</span>
                        <span><strong>Tarjeta:</strong> {{ formatoMoneda(cierre.total_tarjeta) }}</span>
                        <span><strong>Transferencia:</strong> {{ formatoMoneda(cierre.total_transferencia) }}</span>
                        <span v-if="cierre.diferencia !== null"><strong>Diferencia:</strong> {{ formatoMoneda(cierre.diferencia) }}</span>
                    </div>
                    <h3>Productos vendidos</h3>
                    <div v-if="cierre.egresos && cierre.egresos.length" class="cash-expenses">
                        <h4>Detalle de egresos</h4>
                        <p v-for="(e, i) in cierre.egresos" :key="i"><strong>{{ formatoMoneda(e.monto) }}</strong> · {{ e.concepto }} <span v-if="e.comprobante"> · Referencia: {{ e.comprobante }}</span></p>
                    </div>
                    <p><strong>Reembolsos en efectivo:</strong> {{ formatoMoneda(cierre.reembolsos_efectivo) }}</p>
                    <div v-if="cierre.productos.length" class="table-responsive">
                        <table class="table table-sm table-hover align-middle">
                            <thead class="table-light">
                                <tr><th>Producto</th><th>Código</th><th class="text-end">Unidades</th><th class="text-end">Ingresos brutos</th></tr>
                            </thead>
                            <tbody>
                                <tr v-for="producto in cierre.productos" :key="producto.producto_id">
                                    <td>{{ producto.producto }}</td>
                                    <td>{{ producto.codigo }}</td>
                                    <td class="text-end">{{ producto.unidades }}</td>
                                    <td class="text-end">{{ formatoMoneda(producto.ingresos_brutos) }}</td>
                                </tr>
                            </tbody>
                        </table>
                    </div>
                    <p v-else class="text-muted mb-1">Este cierre no tiene productos asociados a sus ventas.</p>
                    <p class="cash-close-footnote">El total neto se conserva al confirmar el cierre e incluye sus reembolsos, incluso de ventas anteriores. Los ingresos por producto son brutos.</p>
                </div>
            </article>
            </section>
        </section>
    `,
    data() {
        const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
        const hace30Dias = new Date(hoy + 'T12:00:00Z');
        hace30Dias.setUTCDate(hace30Dias.getUTCDate() - 29);
        return {
            fechaInicio: hace30Dias.toISOString().slice(0, 10),
            fechaFin: hoy,
            sucursalId: '',
            sucursales: [],
            cierres: [],
            cierreExpandidoId: null,
            loading: false,
            consultado: false,
            error: ''
        };
    },
    computed: {
        cierresPorDia() {
            const grupos = new Map();
            for (const cierre of this.cierres) {
                if (!grupos.has(cierre.fecha)) grupos.set(cierre.fecha, { fecha: cierre.fecha, cierres: [], centavos: 0 });
                const grupo = grupos.get(cierre.fecha);
                grupo.cierres.push(cierre);
                grupo.centavos += Math.round(Number(cierre.total_vendido || 0) * 100);
            }
            return [...grupos.values()].sort((a, b) => b.fecha.localeCompare(a.fecha)).map(grupo => ({ ...grupo, total: grupo.centavos / 100 }));
        },
        totalVendido() {
            return this.cierres.reduce((total, cierre) => total + Number(cierre.total_vendido || 0), 0);
        },
        totalTransacciones() {
            return this.cierres.reduce((total, cierre) => total + Number(cierre.cantidad_ventas || 0), 0);
        }
    },
    methods: {
        formatoFechaGrupo(fecha) {
            const texto = new Intl.DateTimeFormat('es-MX', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(fecha + 'T12:00:00Z'));
            return texto.charAt(0).toUpperCase() + texto.slice(1);
        },
        async cargarCierres() {
            this.loading = true;
            this.error = '';
            this.consultado = false;
            this.cierreExpandidoId = null;
            try {
                const respuesta = await axios.get(`${window.location.origin}/api/ventas/reportes/cierres-caja-detalle`, {
                    params: {
                        fecha_inicio: this.fechaInicio,
                        fecha_fin: this.fechaFin,
                        sucursal_id: this.sucursalId || undefined
                    },
                    headers: { Authorization: `Bearer ${this.token}` }
                });
                this.cierres = respuesta.data.cierres || [];
                this.consultado = true;
            } catch (err) {
                this.error = err.response?.data?.error || 'No se pudieron cargar los cierres de caja';
            } finally {
                this.loading = false;
            }
        },
        async cargarSucursales() {
            try {
                const respuesta = await axios.get(`${window.location.origin}/api/admin/sucursales-publico`, {
                    headers: { Authorization: `Bearer ${this.token}` }
                });
                this.sucursales = Array.isArray(respuesta.data) ? respuesta.data.filter(sucursal => sucursal && sucursal.id && sucursal.nombre) : [];
            } catch (err) {
                this.error = err.response?.data?.error || 'No se pudieron cargar las sucursales';
            }
        },
        alternarDetalle(cierreId) {
            this.cierreExpandidoId = this.cierreExpandidoId === cierreId ? null : cierreId;
        },
        formatoMoneda(valor) {
            return new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(Number(valor) || 0);
        },
        formatoFechaCorta(fecha) {
            return new Date(`${fecha}T12:00:00`).toLocaleDateString('es-MX', { year: 'numeric', month: 'short', day: '2-digit' });
        },
        formatoHora(fecha) {
            const conZona = /(?:Z|[+-]\d{2}:\d{2})$/.test(fecha) ? fecha : fecha + '-06:00';
            return new Date(conZona).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Mexico_City' });
        }
    },
    mounted() {
        this.cargarSucursales();
        this.cargarCierres();
    },
    watch: {
        token(nuevoToken) {
            if (nuevoToken) {
                this.cargarSucursales();
                this.cargarCierres();
            }
        }
    }
};

// ==================== DEVOLUCIONES ====================

const DevolucionesView = {
    template: `
        <div class="container-fluid mt-4">
            <h2>Gestión de Devoluciones</h2>
            
            <div v-if="error" class="alert alert-danger alert-dismissible fade show">
                {{ error }}
                <button type="button" class="btn-close" @click="error = ''"></button>
            </div>
            
            <div class="card reportes-filtros devoluciones-filtros">
                <div class="form-group">
                    <label class="form-label" for="devoluciones-sucursal">Sucursal activa</label>
                    <input id="devoluciones-sucursal" class="form-control-fecha" :value="nombreSucursalActiva" readonly>
                </div>
                <div class="reportes-filtros-accion">
                    <button class="btn btn-primary" @click="obtenerVentasDelDia" :disabled="loading">
                        <span v-if="loading">Cargando...</span>
                        <span v-else>Cargar Ventas</span>
                    </button>
                </div>
            </div>
            
            <!-- VENTAS DEL DÍA -->
            <div class="card mb-4">
                <div class="card-header bg-dark text-white">
                    <h5 class="mb-0">Ventas del Día - {{ ventas.length }} registros</h5>
                </div>
                <div class="card-body">
                    <div v-if="ventas.length === 0" class="alert alert-info">
                        No hay ventas para este período
                    </div>
                    
                    <div v-else class="table-responsive">
                        <table class="table table-hover">
                            <thead class="table-light">
                                <tr>
                                    <th>Venta</th>
                                    <th>Hora</th>
                                    <th>Cajero</th>
                                    <th>Total</th>
                                    <th>Acciones</th>
                                </tr>
                            </thead>
                            <tbody>
                                <template v-for="venta in ventas" :key="venta.id">
                                    <tr @click="seleccionarVenta(venta)" style="cursor: pointer;" 
                                        :class="{ 'table-active': ventaSeleccionada && ventaSeleccionada.id === venta.id }">
                                        <td><strong>#{{ venta.numero_venta }}</strong></td>
                                        <td>{{ formatoFecha(venta.created_at) }}</td>
                                        <td>{{ venta.cajero_nombre }}</td>
                                        <td>{{ formatoMoneda(venta.total) }}</td>
                                        <td>
                                            <button class="btn btn-sm btn-info" @click.stop="seleccionarVenta(venta)">
                                                Ver Detalles
                                            </button>
                                        </td>
                                    </tr>
                                    
                                    <!-- DETALLES DE VENTA -->
                                    <tr v-if="ventaSeleccionada && ventaSeleccionada.id === venta.id" :class="{ 'table-active': true }">
                                        <td colspan="5">
                                            <div class="p-3 bg-light rounded">
                                                <h6 class="mb-2">Productos en esta venta:</h6>
                                                <div class="table-responsive">
                                                    <table class="table table-sm table-bordered">
                                                        <thead>
                                                            <tr>
                                                                <th>Producto</th>
                                                                <th>Cantidad</th>
                                                                <th>Precio Unit.</th>
                                                                <th>Subtotal</th>
                                                                <th>Devoluciones</th>
                                                                <th>Acción</th>
                                                            </tr>
                                                        </thead>
                                                        <tbody>
                                                            <tr v-for="detalle in venta.detalles" :key="detalle.id">
                                                                <td>{{ detalle.producto_nombre }}</td>
                                                                <td>{{ detalle.cantidad }}</td>
                                                                <td>{{ formatoMoneda(detalle.precio_unitario) }}</td>
                                                                <td>{{ formatoMoneda(detalle.subtotal) }}</td>
                                                                <td>
                                                                    <span v-if="devoluciones.filter(d => d.detalle_venta_id === detalle.id).length > 0" class="badge bg-warning">
                                                                        {{ devoluciones.filter(d => d.detalle_venta_id === detalle.id).reduce((sum, d) => sum + d.cantidad_devuelta, 0) }} devueltas
                                                                    </span>
                                                                    <span v-else class="text-muted">-</span>
                                                                </td>
                                                                <td>
                                                                    <button v-if="$root.puede('devoluciones', 'crear')" class="btn btn-sm btn-danger"
                                                                            @click="mostrarModalDevolucion(venta, detalle)"
                                                                            :disabled="detalle.cantidad <= devoluciones.filter(d => d.detalle_venta_id === detalle.id).reduce((sum, d) => sum + d.cantidad_devuelta, 0)">
                                                                        Devolver
                                                                    </button>
                                                                </td>
                                                            </tr>
                                                        </tbody>
                                                    </table>
                                                </div>
                                            </div>
                                        </td>
                                    </tr>
                                </template>
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>
            
            <!-- Modal Registrar Devolución -->
            <div v-if="modalDevolucion" class="modal-overlay" style="z-index: 1001;">
                <div class="modal" style="max-width: 550px;">
                    
                    <!-- Header -->
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 1.5rem;">
                        <h3 style="margin: 0; color: var(--danger);">↩️ Registrar Devolución</h3>
                        <button @click="modalDevolucion = false" class="modal-close">✕</button>
                    </div>

                    <!-- Product Info Display -->
                    <div v-if="detalleSeleccionado" style="background-color: var(--gray-100); padding: 1rem; border-radius: 0.375rem; margin-bottom: 1.5rem;">
                        <div style="margin-bottom: 0.75rem;">
                            <div style="font-size: 0.875rem; color: var(--gray-600); margin-bottom: 0.25rem;">Producto:</div>
                            <div style="font-size: 1rem; font-weight: 700;">{{ detalleSeleccionado.producto_nombre }}</div>
                        </div>
                        <div style="margin-bottom: 0;">
                            <div style="font-size: 0.875rem; color: var(--gray-600); margin-bottom: 0.25rem;">Cantidad Original:</div>
                            <div style="font-size: 1rem; font-weight: 700;">{{ detalleSeleccionado.cantidad }} unidades</div>
                        </div>
                    </div>

                    <!-- Form Fields -->
                    <div v-if="detalleSeleccionado" style="margin-bottom: 1.5rem;">
                        <!-- Cantidad a Devolver -->
                        <div style="margin-bottom: 1rem;">
                            <label style="display: block; font-size: 0.875rem; font-weight: 600; margin-bottom: 0.5rem;">Cantidad a Devolver</label>
                            <input v-model.number="cantidadDevoluciones" type="number" 
                                   min="1" :max="cantidadDisponible"
                                   style="width: 100%; padding: 0.5rem; border: 1px solid var(--gray-300); border-radius: 0.375rem; font-size: 0.875rem;">
                            <small style="color: var(--gray-600); font-size: 0.75rem; margin-top: 0.25rem; display: block;">Máximo disponible: {{ cantidadDisponible }}</small>
                        </div>

                        <div class="cash-expenses">
                            <h4>Reembolso por método</h4>
                            <p class="cash-register-help">Indica cómo se devuelve el dinero. El efectivo se descuenta de la caja del empleado que realizó la venta.</p>
                            <p v-if="ventaSeleccionada.error_conciliacion" class="alert alert-danger">{{ ventaSeleccionada.error_conciliacion }}</p>
                            <div v-for="metodo in ['efectivo', 'tarjeta', 'transferencia']" :key="metodo" class="form-group">
                                <label :for="'reembolso-' + metodo">{{ metodo }} (disponible: {{ formatoMoneda(ventaSeleccionada.pagos_disponibles?.[metodo]) }})</label>
                                <input :id="'reembolso-' + metodo" v-model.number="reembolsos[metodo]" type="number" min="0" step="0.01" :max="ventaSeleccionada.pagos_disponibles?.[metodo] || 0">
                            </div>
                            <strong>Total a reembolsar: {{ formatoMoneda(Object.values(reembolsos).reduce((s, n) => s + Number(n || 0), 0)) }}</strong>
                            <p v-if="error" class="alert alert-danger">{{ error }}</p>
                        </div>
                        <!-- Motivo Dropdown -->
                        <div style="margin-bottom: 1rem;">
                            <label style="display: block; font-size: 0.875rem; font-weight: 600; margin-bottom: 0.5rem;">Motivo de la Devolución</label>
                            <select v-model="motivoDevoluciones" style="width: 100%; padding: 0.5rem; border: 1px solid var(--gray-300); border-radius: 0.375rem; font-size: 0.875rem;">
                                <option value="">Selecciona un motivo</option>
                                <option value="Defectuoso">Defectuoso</option>
                                <option value="Cambio de opinión">Cambio de opinión</option>
                                <option value="Falta de stock">Falta de stock</option>
                                <option value="Error de venta">Error de venta</option>
                                <option value="Dañado en tránsito">Dañado en tránsito</option>
                                <option value="Otro">Otro</option>
                            </select>
                        </div>

                        <!-- Notas Adicionales -->
                        <div style="margin-bottom: 1rem;">
                            <label style="display: block; font-size: 0.875rem; font-weight: 600; margin-bottom: 0.5rem;">Notas Adicionales (opcional)</label>
                            <textarea v-model="notasDevoluciones" rows="3" style="width: 100%; padding: 0.5rem; border: 1px solid var(--gray-300); border-radius: 0.375rem; font-size: 0.875rem; font-family: inherit; resize: vertical;"></textarea>
                        </div>
                    </div>

                    <!-- Amount Summary -->
                    <div style="background-color: #ffe8e8; padding: 1rem; border-radius: 0.375rem; margin-bottom: 1.5rem; border: 1px solid #ffcccc;">
                        <div style="display: flex; justify-content: space-between; align-items: center;">
                            <span style="font-size: 0.875rem; font-weight: 600; color: var(--danger);">Monto a Revertir:</span>
                            <span style="font-size: 1.25rem; font-weight: 700; color: var(--danger);">{{ formatoMoneda(detalleSeleccionado.precio_unitario * cantidadDevoluciones) }}</span>
                        </div>
                    </div>

                    <!-- Action Buttons -->
                    <div style="display: flex; gap: 0.5rem;">
                        <button @click="modalDevolucion = false" class="btn btn-secondary" style="flex: 1;">Cancelar</button>
                        <button v-if="$root.puede('devoluciones', 'crear')" @click="registrarDevolucion" class="btn btn-danger" style="flex: 1;" :disabled="loading || cantidadDevoluciones <= 0 || !!ventaSeleccionada.error_conciliacion">
                            ↩️ Registrar Devolución
                        </button>
                    </div>
                </div>
            </div>
            
            <!-- HISTORIAL DE DEVOLUCIONES -->
            <div class="card">
                <div class="card-header bg-dark text-white">
                    <h5 class="mb-0">Historial de Devoluciones - {{ devoluciones.length }} registros</h5>
                </div>
                <div class="card-body">
                    <div v-if="devoluciones.length === 0" class="alert alert-info">
                        No hay devoluciones registradas
                    </div>
                    
                    <div v-else class="table-responsive">
                        <table class="table table-sm">
                            <thead class="table-light">
                                <tr>
                                    <th>Venta</th>
                                    <th>Producto</th>
                                    <th>Cantidad</th>
                                    <th>Monto</th>
                                    <th>Reembolso</th>
                                    <th>Motivo</th>
                                    <th>Administrador</th>
                                    <th>Fecha</th>
                                    <th>Acción</th>
                                </tr>
                            </thead>
                            <tbody>
                                <tr v-for="dev in devoluciones" :key="dev.id">
                                    <td>{{ dev.numero_venta }}</td>
                                    <td>{{ dev.producto_nombre }}</td>
                                    <td>{{ dev.cantidad_devuelta }}</td>
                                    <td>{{ formatoMoneda(dev.monto_devuelto) }}</td>
                                    <td><span v-if="dev.conciliacion_pendiente">Histórico: método no registrado</span><div v-for="(monto, metodo) in dev.reembolsos" :key="metodo">{{ metodo }}: {{ formatoMoneda(monto) }}</div><small v-if="dev.caja_empleado_nombre">Caja: {{ dev.caja_empleado_nombre }}</small></td>
                                    <td><span class="badge bg-warning text-dark">{{ dev.motivo }}</span></td>
                                    <td>{{ dev.usuario_nombre }}</td>
                                    <td>{{ formatoFecha(dev.created_at) }}</td>
                                    <td>
                                        <button v-if="$root.puede('devoluciones', 'eliminar')" class="btn btn-sm btn-outline-danger" @click="cancelarDevolucion(dev.id)">
                                            Revertir
                                        </button>
                                    </td>
                                </tr>
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>
        </div>
    `,
    data() {
        return {
            apiUrl: window.location.origin,
            token: localStorage.getItem('token'),
            userRole: localStorage.getItem('userRole'),
            consultaVersion: 0,
            ventas: [],
            devoluciones: [],
            ventaSeleccionada: null,
            modalDevolucion: false,
            detalleSeleccionado: null,
            cantidadDevoluciones: 1,
            reembolsos: { efectivo: 0, tarjeta: 0, transferencia: 0 },
            motivoDevoluciones: '',
            notasDevoluciones: '',
            loading: false,
            error: ''
        };
    },
    watch: {
        sucursal_id() {
            this.modalDevolucion = false;
            this.detalleSeleccionado = null;
            this.ventaSeleccionada = null;
            this.ventas = []; this.devoluciones = [];
            this.obtenerVentasDelDia();
        }
    },
    computed: {
        sucursal_id() { return this.$root.userSucursal || ''; },
        nombreSucursalActiva() {
            return (this.$root.sucursalesAcceso || []).find(s => s.id === this.sucursal_id)?.nombre || 'Sin sucursal activa';
        },
        cantidadDisponible() {
            if (!this.detalleSeleccionado) return 0;
            const yaDevueltas = this.devoluciones
                .filter(d => d.detalle_venta_id === this.detalleSeleccionado.id)
                .reduce((sum, d) => sum + d.cantidad_devuelta, 0);
            return this.detalleSeleccionado.cantidad - yaDevueltas;
        }
    },
    methods: {
        async obtenerVentasDelDia() {
            const version = ++this.consultaVersion;
            const sucursal = this.sucursal_id;
            this.error = '';
            this.ventaSeleccionada = null;
            if (!sucursal) { this.ventas = []; this.devoluciones = []; this.loading = false; return; }
            this.loading = true;
            try {
                const config = { params: { sucursal_id: sucursal }, headers: { Authorization: `Bearer ${this.token}` } };
                const [ventas, historial] = await Promise.all([
                    axios.get(`${this.apiUrl}/api/devoluciones/ventas-dia`, config),
                    axios.get(`${this.apiUrl}/api/devoluciones`, config)
                ]);
                if (version !== this.consultaVersion || sucursal !== this.sucursal_id) return;
                this.ventas = ventas.data.ventas || [];
                this.devoluciones = historial.data.devoluciones || [];
            } catch (err) {
                if (version === this.consultaVersion) this.error = err.response?.data?.error || 'Error cargando devoluciones';
            } finally {
                if (version === this.consultaVersion) this.loading = false;
            }
        },
        seleccionarVenta(venta) {
            if (this.ventaSeleccionada && this.ventaSeleccionada.id === venta.id) {
                this.ventaSeleccionada = null;
            } else {
                this.ventaSeleccionada = venta;
            }
        },
        mostrarModalDevolucion(venta, detalle) {
            this.ventaSeleccionada = venta;
            this.detalleSeleccionado = detalle;
            this.cantidadDevoluciones = 1;
            this.motivoDevoluciones = '';
            this.notasDevoluciones = '';
            this.error = '';
            this.reembolsos = { efectivo: 0, tarjeta: 0, transferencia: 0 };
            const disponibles = Object.entries(venta.pagos_disponibles || {}).filter(([, monto]) => monto > 0);
            if (disponibles.length === 1) this.reembolsos[disponibles[0][0]] = detalle.precio_unitario;
            this.modalDevolucion = true;
        },
        registrarDevolucion() {
            if (this.loading) return;
            if (!this.detalleSeleccionado || this.cantidadDevoluciones <= 0) {
                this.error = 'Por favor completa todos los campos requeridos';
                return;
            }
            
            this.loading = true;
            axios.post(`${this.apiUrl}/api/devoluciones`, {
                venta_id: this.ventaSeleccionada.id,
                detalle_venta_id: this.detalleSeleccionado.id,
                cantidad_devuelta: this.cantidadDevoluciones,
                motivo: [this.motivoDevoluciones, this.notasDevoluciones].filter(Boolean).join(' · '),
                reembolsos: Object.fromEntries(Object.entries(this.reembolsos).map(([k, v]) => [k, Number(v || 0)]))
            }, {
                headers: { 'Authorization': `Bearer ${this.token}` }
            })
            .then(response => {
                this.error = '';
                alert('Devolución registrada exitosamente');
                this.modalDevolucion = false;
                this.obtenerVentasDelDia();
            })
            .catch(err => {
                this.error = err.response?.data?.error || 'Error registrando devolución';
            })
            .finally(() => {
                this.loading = false;
            });
        },
        cargarHistorialDevoluciones() { return this.obtenerVentasDelDia(); },
        cancelarDevolucion(devolucionId) {
            if (!confirm('¿Estás seguro de que deseas revertir esta devolución?')) return;
            
            this.loading = true;
            axios.delete(`${this.apiUrl}/api/devoluciones/${devolucionId}`, {
                headers: { 'Authorization': `Bearer ${this.token}` }
            })
            .then(response => {
                this.error = '';
                alert('Devolución revertida exitosamente');
                this.obtenerVentasDelDia();
            })
            .catch(err => {
                this.error = err.response?.data?.error || 'Error revirtiendo devolución';
            })
            .finally(() => {
                this.loading = false;
            });
        },
        formatoMoneda(valor) {
            return new Intl.NumberFormat('es-AR', {
                style: 'currency',
                currency: 'ARS'
            }).format(valor || 0);
        },
        formatoFecha(fecha) {
            return new Date(fecha).toLocaleString('es-AR', {
                year: 'numeric',
                month: '2-digit',
                day: '2-digit',
                hour: '2-digit',
                minute: '2-digit'
            });
        }
    },
    mounted() {
        this.obtenerVentasDelDia();
    }
};

// ==========================================
// COMPATIBILIDAD - Búsqueda de micas compatibles
// ==========================================
const CompatibilidadView = {
    template: `
        <div class="view-container compatibilidad-view">
            <h2>🔍 Compatibilidad de Micas</h2>
            <p style="color: var(--gray-600); margin-bottom: 2rem;">
                Busca modelos de celular compatibles con micas de cristal templado. 
                Descubre qué otras micas pueden adaptarse a tu dispositivo.
            </p>
            
            <!-- Formulario de búsqueda -->
            <div class="card" style="margin-bottom: 2rem;">
                <h3>Buscar Compatibilidad</h3>
                <div class="form-group">
                    <label for="modelo-celular">Modelo de Celular</label>
                    <input 
                        v-model="modeloCelular" 
                        id="modelo-celular" 
                        type="text" 
                        placeholder="ej: Motorola G9 Play, Samsung Galaxy A12, iPhone 13, etc."
                        @keyup.enter="buscarCompatibilidad(false)"
                    />
                    <small style="color: var(--gray-500);">Ingresa el nombre del modelo exacto o aproximado</small>
                </div>
                
                <div class="btn-group">
                    <button v-if="$root.puede('compatibilidad', 'buscar')"
                        @click="buscarCompatibilidad(false)" 
                        class="btn btn-primary"
                        :disabled="!modeloCelular || cargando"
                    >
                        {{ cargando ? '🔄 Buscando...' : '🔍 Buscar Compatibilidad' }}
                    </button>
                    <button @click="limpiar" class="btn btn-secondary">Limpiar</button>
                    <button v-if="$root.puede('compatibilidad', 'buscar')" @click="buscarCompatibilidad(true)" class="btn btn-secondary" :disabled="cargando || !modeloCelular.trim()">Consultar nuevas sugerencias de IA</button>
                </div>
            </div>
            
            <!-- Mensaje de error -->
            <div v-if="error" class="alert alert-danger" style="margin-bottom: 2rem;">
                <strong>❌ Error:</strong> {{ error }}
            </div>
            
            <!-- Mensaje de alerta -->
            <div v-if="alerta" class="alert alert-warning" style="margin-bottom: 2rem;">
                <strong>ℹ️ Nota:</strong> {{ alerta }}
            </div>
            
            <!-- Resultados -->
            <div v-if="resultados && resultados.modelo_solicitado" class="card">
                <h3>📱 Resultados para: <strong>{{ resultados.modelo_solicitado }}</strong></h3>
                
                <div style="margin-top: 1.5rem;">
                    <h4>Micas Compatibles:</h4>
                    <div v-if="resultados.compatibles && resultados.compatibles.length > 0">
                        <div 
                            v-for="(mica, idx) in resultados.compatibles" 
                            :key="idx"
                            class="compatibility-item"
                            :style="{'border-left': getColorBorde(mica.nivel_compatibilidad)}"
                        >
                            <div style="display: flex; justify-content: space-between; align-items: start;">
                                <div style="flex: 1;">
                                    <h5 style="margin: 0 0 0.5rem 0;">
                                        {{ getNivelIcon(mica.nivel_compatibilidad) }}
                                        {{ mica.modelo }}
                                    </h5>
                                    <p style="margin: 0.3rem 0; color: var(--gray-600);">
                                        <strong>Marca:</strong> {{ mica.marca }}
                                    </p>
                                    <p><strong>{{ mica.verificada ? 'Verificada por el personal' : 'Sin verificar físicamente' }}</strong></p>
                                    <p v-if="mica.verificada">{{ mica.notas }} · {{ mica.verificada_por }}</p>
                                    <button v-if="(!mica.verificada) && ($root.puede('compatibilidad', 'verificar'))" class="btn btn-secondary btn-sm" @click="iniciarVerificacion(mica)">Registrar comprobación</button>
                                    <button v-else-if="mica.puede_retirar && $root.puede('compatibilidad', 'eliminar')" class="btn btn-secondary btn-sm" @click="retirarVerificacion(mica)" :disabled="guardandoVerificacion">Retirar verificación</button>
                                    <!-- Razón desactivada para simplificar los resultados.
                                    <p style="margin: 0.3rem 0; color: var(--gray-700);">
                                        <strong>Razón:</strong> {{ mica.razon }}
                                    </p>
                                    -->
                                </div>
                                <div style="text-align: right;">
                                    <span :class="getNivelClase(mica.nivel_compatibilidad)">
                                        {{ getNivelTexto(mica.nivel_compatibilidad) }}
                                    </span>
                                </div>
                            </div>
                        </div>
                    </div>
                    <div v-else style="color: var(--gray-500); padding: 1rem; text-align: center;">
                        No hay opciones de compatibilidad disponibles
                    </div>
                </div>
                
                <div v-if="resultados.notas" style="margin-top: 1.5rem; padding: 1rem; background-color: var(--light-gray); border-radius: 6px; border-left: 4px solid var(--warning);">
                    <p style="margin: 0;">
                        <strong>⚠️ Notas importantes:</strong>
                    </p>
                    <p style="margin: 0.5rem 0 0 0; color: var(--gray-700);">
                        {{ resultados.notas }}
                    </p>
                </div>
            </div>
            
            <section class="card" style="margin-top: 1.5rem;">
                <h3>Registrar compatibilidad comprobada</h3>
                <p class="cash-register-help">Guarda pruebas realizadas por el personal, incluso si la IA no está disponible.</p>
                <div class="form-group"><label>Modelo del celular</label><input v-model="verificacion.modelo_celular" maxlength="200" placeholder="Modelo al que se colocó la mica"></div>
                <div class="form-group"><label>Modelo de mica compatible</label><input v-model="verificacion.mica" maxlength="200"></div>
                <div class="form-group"><label>Marca de la mica</label><input v-model="verificacion.marca" maxlength="100"></div>
                <div class="form-group"><label>Resultado de la comprobación *</label><textarea v-model="verificacion.notas" rows="2" maxlength="2000" placeholder="Describe el ajuste y cualquier limitación"></textarea></div>
                <label><input type="checkbox" v-model="verificacion.confirmada"> Confirmo que se comprobó físicamente la compatibilidad</label>
                <button v-if="$root.puede('compatibilidad', 'verificar')" class="btn btn-success" style="margin-top: 1rem;" @click="guardarVerificacion" :disabled="guardandoVerificacion || !verificacion.confirmada">Guardar verificación</button>
            </section>
            <section class="card" style="margin-top: 1.5rem;">
                <h3>Historial de consultas</h3>
                <div class="form-group"><label>Filtrar por modelo</label><input v-model="filtroHistorial" @keyup.enter="cargarHistorial(1)"></div>
                <button class="btn btn-secondary btn-sm" @click="cargarHistorial(1)">Consultar historial</button>
                <p v-if="errorHistorial" class="alert alert-danger">{{ errorHistorial }}</p>
                <p v-if="!historial.length">No hay consultas guardadas para este filtro.</p>
                <div v-for="consulta in historial" :key="consulta.id" style="padding: 1rem 0; border-bottom: 1px solid var(--gray-200);">
                    <strong>{{ consulta.modelo }}</strong> · {{ new Date(consulta.created_at).toLocaleString('es-MX') }} · {{ consulta.origen }}
                    <button class="btn btn-secondary btn-sm" @click="abrirConsulta(consulta)">Ver resultado</button>
                </div>
                <div style="margin-top: 1rem;"><button class="btn btn-secondary btn-sm" @click="cargarHistorial(paginaHistorial - 1)" :disabled="paginaHistorial <= 1">Anterior</button> {{ paginaHistorial }} / {{ Math.max(1, paginasHistorial) }} <button class="btn btn-secondary btn-sm" @click="cargarHistorial(paginaHistorial + 1)" :disabled="paginaHistorial >= paginasHistorial">Siguiente</button></div>
            </section>
                        <!-- Estado vacío -->
            <div v-if="!cargando && !resultados.modelo_solicitado" style="text-align: center; padding: 3rem; color: var(--gray-500);">
                <p style="font-size: 1.2rem;">Ingresa un modelo de celular para buscar compatibilidades</p>
            </div>
        </div>
    `,
    props: ['apiUrl', 'token', 'userRole'],
    data() {
        return {
            historial: [], paginaHistorial: 1, paginasHistorial: 1, filtroHistorial: '', errorHistorial: '',
            guardandoVerificacion: false,
            verificacion: { modelo_celular: '', mica: '', marca: '', notas: '', confirmada: false },
            modeloCelular: '',
            resultados: {
                modelo_solicitado: '',
                compatibles: [],
                notas: ''
            },
            cargando: false,
            error: '',
            alerta: ''
        };
    },
    mounted() { this.cargarHistorial(1); },
    methods: {
        async cargarHistorial(page = 1) {
            this.errorHistorial = '';
            try {
                const res = await axios.get('/api/compatibilidad/historial', { params: { page, modelo: this.filtroHistorial }, headers: { Authorization: `Bearer ${this.token}` } });
                this.historial = res.data.consultas;
                this.paginaHistorial = res.data.page;
                this.paginasHistorial = res.data.pages;
            } catch (err) { this.errorHistorial = err.response?.data?.error || 'No se pudo cargar el historial'; }
        },
        abrirConsulta(consulta) { this.modeloCelular = consulta.modelo; this.resultados = consulta.resultado; this.alerta = 'Consulta guardada. Las verificaciones se actualizan al consultar el historial.'; },
        iniciarVerificacion(mica) { this.verificacion = { modelo_celular: this.resultados.modelo_solicitado, mica: mica.modelo, marca: mica.marca || '', notas: '', confirmada: false }; },
        async guardarVerificacion() {
            if (this.guardandoVerificacion) return;
            this.guardandoVerificacion = true; this.error = '';
            try {
                await axios.post('/api/compatibilidad/verificadas', this.verificacion, { headers: { Authorization: `Bearer ${this.token}` } });
                this.modeloCelular = this.verificacion.modelo_celular;
                this.verificacion = { modelo_celular: '', mica: '', marca: '', notas: '', confirmada: false };
                await this.buscarCompatibilidad(false);
            } catch (err) { this.error = err.response?.data?.error || 'No se pudo guardar la verificación'; }
            finally { this.guardandoVerificacion = false; }
        },
        async retirarVerificacion(mica) {
            if (!confirm('¿Retirar esta verificación? La compatibilidad dejará de mostrarse como comprobada.')) return;
            this.guardandoVerificacion = true;
            try {
                await axios.delete(`/api/compatibilidad/verificadas/${mica.id}`, { headers: { Authorization: `Bearer ${this.token}` } });
                this.resultados.compatibles = this.resultados.compatibles.map(item => item.id === mica.id ? { ...item, verificada: false, id: undefined } : item);
                this.cargarHistorial(1);
            } catch (err) { this.error = err.response?.data?.error || 'No se pudo retirar la verificación'; }
            finally { this.guardandoVerificacion = false; }
        },
        async buscarCompatibilidad(actualizar = false) {
            if (this.cargando) return;
            this.error = '';
            this.alerta = '';
            
            if (!this.modeloCelular.trim()) {
                this.error = 'Por favor ingresa un modelo de celular';
                return;
            }
            
            this.cargando = true;
            
            try {
                const response = await axios.post(
                    `${window.location.origin}/api/compatibilidad/buscar`,
                    { modelo_celular: this.modeloCelular, actualizar_ia: actualizar === true },
                    { headers: { Authorization: `Bearer ${this.token}` } }
                );
                
                if (response.data.exito) {
                    this.resultados = response.data.datos;
                    this.alerta = response.data.origen === 'ia' ? 'Las sugerencias de IA no equivalen a una comprobación física.' : 'Resultado recuperado de la base de conocimiento.';
                    this.cargarHistorial(1);
                    
                    // Mostrar alerta si es fallback local
                    if (this.resultados.notas && this.resultados.notas.includes('Por favor configura')) {
                        this.alerta = 'Usando base de datos local. Configura una API de IA para recomendaciones más precisas.';
                    }
                } else {
                    this.error = response.data.error || 'Error en la búsqueda';
                }
            } catch (err) {
                const errorMsg = err.response?.data?.error || err.message;
                
                if (err.response?.status === 503) {
                    this.error = 'API de IA no configurada. Usa la base de datos local o configura OpenAI/Anthropic.';
                } else {
                    this.error = `Error: ${errorMsg}`;
                }
            } finally {
                this.cargando = false;
            }
        },
        limpiar() {
            this.modeloCelular = '';
            this.resultados = {
                modelo_solicitado: '',
                compatibles: [],
                notas: ''
            };
            this.error = '';
            this.alerta = '';
        },
        getNivelIcon(nivel) {
            const icons = {
                'alta': '✅',
                'media': '⚠️',
                'baja': '❌'
            };
            return icons[nivel] || '❓';
        },
        getNivelTexto(nivel) {
            const textos = {
                'alta': 'ALTA COMPATIBILIDAD',
                'media': 'COMPATIBILIDAD MEDIA',
                'baja': 'BAJA COMPATIBILIDAD'
            };
            return textos[nivel] || 'DESCONOCIDA';
        },
        getNivelClase(nivel) {
            const clases = {
                'alta': 'compatibility-badge compatibility-alta',
                'media': 'compatibility-badge compatibility-media',
                'baja': 'compatibility-badge compatibility-baja'
            };
            return clases[nivel] || 'compatibility-badge';
        },
        getColorBorde(nivel) {
            const colores = {
                'alta': '4px solid var(--success)',
                'media': '4px solid var(--warning)',
                'baja': '4px solid var(--danger)'
            };
            return colores[nivel] || '4px solid var(--gray-400)';
        }
    }
};

// ============= COMPONENTE: REPARACIONES =============
function crearFormularioReparacionVacio() {
    return {
        nombre_cliente: '', telefono_cliente: '', marca_id: '', modelo_nombre: '',
        tipo_reparacion_id: '', costo: '', sucursal_id: '',
        fecha: new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' }),
        diagnostico: '', tecnico: '', fecha_prometida: '', anticipo: 0, estado: 'registrada'
    };
}

const ReparacionesView = {
    props: {
        apiUrl: String,
        token: String,
        userRole: String
    },
    template: `
        <div style="padding: 1rem;">
            <div class="reportes-tabs repair-tabs" role="tablist" aria-label="Reparaciones">
                <button v-for="tab in tabsReparaciones" :key="tab.id" type="button"
                    role="tab" :id="'repair-tab-' + tab.id" :aria-controls="'repair-panel-' + tab.id"
                    :aria-selected="seccionActiva === tab.id" :tabindex="seccionActiva === tab.id ? 0 : -1"
                    :class="{ activo: seccionActiva === tab.id }"
                    @click="seccionActiva = tab.id" @keydown="navegarTabsReparaciones($event, tab.id)">
                    {{ tab.nombre }}
                </button>
            </div>

            <div v-if="$root.puede('reparaciones', 'catalogo')" v-show="seccionActiva === 'configuracion'"
                role="tabpanel" id="repair-panel-configuracion" aria-labelledby="repair-tab-configuracion">
                <div class="reportes-tabs repair-tabs" role="tablist" aria-label="Configuración de reparaciones">
                    <button v-for="tab in tabsConfiguracion" :key="tab.id" type="button"
                        role="tab" :id="'repair-tab-' + tab.id" :aria-controls="'repair-panel-' + tab.id"
                        :aria-selected="configuracionActiva === tab.id" :tabindex="configuracionActiva === tab.id ? 0 : -1"
                        :class="{ activo: configuracionActiva === tab.id }"
                        @click="configuracionActiva = tab.id" @keydown="navegarTabsReparaciones($event, tab.id, true)">
                        {{ tab.nombre }}
                    </button>
                </div>
                <!-- Marcas -->
                <div v-show="configuracionActiva === 'marcas'" class="card repair-panel" role="tabpanel" id="repair-panel-marcas" aria-labelledby="repair-tab-marcas">
                    <div class="card-header">
                        <h3>Gestión de Marcas</h3>
                        <button v-if="!editandoMarcaId" @click="mostrarFormularioMarca = !mostrarFormularioMarca" class="btn btn-primary btn-sm">
                            {{ mostrarFormularioMarca ? 'Cancelar' : '+ Nueva Marca' }}
                        </button>
                    </div>

                    <div v-if="mostrarFormularioMarca && !editandoMarcaId" class="form-group" style="background: var(--gray-100); padding: 1rem; border-radius: 0.375rem; margin-bottom: 1rem;">
                        <label>Nombre de Marca</label>
                        <input v-model="formularioMarca.nombre" type="text" placeholder="Ej: Samsung" required>
                        <div style="margin-top: 0.5rem;">
                            <button @click="guardarMarca" class="btn btn-success btn-sm">Guardar</button>
                            <button @click="mostrarFormularioMarca = false" class="btn btn-secondary btn-sm" style="margin-left: 0.5rem;">Cancelar</button>
                        </div>
                    </div>
                    
                    <div v-if="editandoMarcaId" class="form-group" style="background: var(--yellow-100); padding: 1rem; border-radius: 0.375rem; margin-bottom: 1rem; border-left: 4px solid var(--warning);">
                        <h4 style="margin-top: 0;">Editar Marca</h4>
                        <label>Nombre de Marca</label>
                        <input v-model="formularioMarca.nombre" type="text" placeholder="Ej: Samsung" required>
                        <div style="margin-top: 0.5rem;">
                            <button @click="guardarEdicionMarca" class="btn btn-success btn-sm">Guardar Cambios</button>
                            <button @click="cancelarEdicionMarca" class="btn btn-secondary btn-sm" style="margin-left: 0.5rem;">Cancelar</button>
                        </div>
                    </div>

                    <table>
                        <thead>
                            <tr>
                                <th>Nombre</th>
                                <th>Estado</th>
                                <th>Acciones</th>
                            </tr>
                        </thead>
                        <tbody>
                            <tr v-for="marca in marcas" :key="marca.id">
                                <td>{{ marca.nombre }}</td>
                                <td><span :style="{color: marca.is_active ? 'var(--success)' : 'var(--danger)'}">{{ marca.is_active ? '✓ Activa' : '✗ Inactiva' }}</span></td>
                                <td>
                                    <button @click="iniciarEdicionMarca(marca)" class="btn btn-primary btn-sm">Editar</button>
                                    <button @click="eliminarMarca(marca.id)" class="btn btn-danger btn-sm" style="margin-left: 0.25rem;">Eliminar</button>
                                </td>
                            </tr>
                        </tbody>
                    </table>
                    
                    <!-- Paginación Marcas -->
                    <div style="display: flex; justify-content: center; gap: 1rem; margin-top: 1rem; align-items: center; flex-wrap: wrap;">
                        <div style="display: flex; gap: 0.5rem; align-items: center;">
                            <label style="font-size: 0.875rem; white-space: nowrap;">Mostrar:</label>
                            <select v-model.number="itemsPerPageMarcas" @change="cambiarItemsPerPageMarcas" style="padding: 0.375rem; border: 1px solid var(--gray-300); border-radius: 0.375rem;">
                                <option :value="5">5</option>
                                <option :value="10">10</option>
                                <option :value="15">15</option>
                                <option :value="20">20</option>
                            </select>
                        </div>
                        <div style="display: flex; gap: 0.5rem; align-items: center;">
                            <button @click="irAPaginaMarcas(paginaMarcas - 1)" :disabled="paginaMarcas === 1" class="btn btn-secondary btn-sm">← Anterior</button>
                            <span style="min-width: 100px; text-align: center;">Página {{ paginaMarcas }} de {{ totalPagesMarcas }}</span>
                            <button @click="irAPaginaMarcas(paginaMarcas + 1)" :disabled="paginaMarcas === totalPagesMarcas" class="btn btn-secondary btn-sm">Siguiente →</button>
                        </div>
                    </div>
                </div>

                <!-- Modelos -->
                <div v-show="configuracionActiva === 'modelos'" class="card repair-panel" role="tabpanel" id="repair-panel-modelos" aria-labelledby="repair-tab-modelos">
                    <div class="card-header">
                        <h3>Gestión de Modelos</h3>
                        <button v-if="!editandoModeloId" @click="mostrarFormularioModelo = !mostrarFormularioModelo" class="btn btn-primary btn-sm">
                            {{ mostrarFormularioModelo ? 'Cancelar' : '+ Nuevo Modelo' }}
                        </button>
                    </div>

                    <div v-if="mostrarFormularioModelo && !editandoModeloId" class="form-group" style="background: var(--gray-100); padding: 1rem; border-radius: 0.375rem; margin-bottom: 1rem;">
                        <label>Marca</label>
                        <select v-model="formularioModelo.marca_id" required>
                            <option value="">Selecciona una marca</option>
                            <option v-for="marca in marcasDisponibles" :key="marca.id" :value="marca.id">{{ marca.nombre }}</option>
                        </select>
                        <label style="margin-top: 0.5rem;">Nombre del Modelo</label>
                        <input v-model="formularioModelo.nombre" type="text" placeholder="Ej: A32 4G" required>
                        <div style="margin-top: 0.5rem;">
                            <button @click="guardarModelo" class="btn btn-success btn-sm">Guardar</button>
                            <button @click="mostrarFormularioModelo = false" class="btn btn-secondary btn-sm" style="margin-left: 0.5rem;">Cancelar</button>
                        </div>
                    </div>
                    
                    <div v-if="editandoModeloId" class="form-group" style="background: var(--yellow-100); padding: 1rem; border-radius: 0.375rem; margin-bottom: 1rem; border-left: 4px solid var(--warning);">
                        <h4 style="margin-top: 0;">Editar Modelo</h4>
                        <label>Marca</label>
                        <select v-model="formularioModelo.marca_id" required>
                            <option value="">Selecciona una marca</option>
                            <option v-for="marca in marcasDisponibles" :key="marca.id" :value="marca.id">{{ marca.nombre }}</option>
                        </select>
                        <label style="margin-top: 0.5rem;">Nombre del Modelo</label>
                        <input v-model="formularioModelo.nombre" type="text" placeholder="Ej: A32 4G" required>
                        <div style="margin-top: 0.5rem;">
                            <button @click="guardarEdicionModelo" class="btn btn-success btn-sm">Guardar Cambios</button>
                            <button @click="cancelarEdicionModelo" class="btn btn-secondary btn-sm" style="margin-left: 0.5rem;">Cancelar</button>
                        </div>
                    </div>

                    <table>
                        <thead>
                            <tr>
                                <th>Marca</th>
                                <th>Modelo</th>
                                <th>Estado</th>
                                <th>Acciones</th>
                            </tr>
                        </thead>
                        <tbody>
                            <tr v-for="modelo in modelos" :key="modelo.id">
                                <td>{{ modelo.marca_nombre }}</td>
                                <td>{{ modelo.nombre }}</td>
                                <td><span :style="{color: modelo.is_active ? 'var(--success)' : 'var(--danger)'}">{{ modelo.is_active ? '✓' : '✗' }}</span></td>
                                <td>
                                    <button @click="iniciarEdicionModelo(modelo)" class="btn btn-primary btn-sm">Editar</button>
                                    <button @click="eliminarModelo(modelo.id)" class="btn btn-danger btn-sm" style="margin-left: 0.25rem;">Eliminar</button>
                                </td>
                            </tr>
                        </tbody>
                    </table>
                    
                    <!-- Paginación Modelos -->
                    <div style="display: flex; justify-content: center; gap: 1rem; margin-top: 1rem; align-items: center; flex-wrap: wrap;">
                        <div style="display: flex; gap: 0.5rem; align-items: center;">
                            <label style="font-size: 0.875rem; white-space: nowrap;">Mostrar:</label>
                            <select v-model.number="itemsPerPageModelos" @change="cambiarItemsPerPageModelos" style="padding: 0.375rem; border: 1px solid var(--gray-300); border-radius: 0.375rem;">
                                <option :value="5">5</option>
                                <option :value="10">10</option>
                                <option :value="15">15</option>
                                <option :value="20">20</option>
                            </select>
                        </div>
                        <div style="display: flex; gap: 0.5rem; align-items: center;">
                            <button @click="irAPaginaModelos(paginaModelos - 1)" :disabled="paginaModelos === 1" class="btn btn-secondary btn-sm">← Anterior</button>
                            <span style="min-width: 100px; text-align: center;">Página {{ paginaModelos }} de {{ totalPagesModelos }}</span>
                            <button @click="irAPaginaModelos(paginaModelos + 1)" :disabled="paginaModelos === totalPagesModelos" class="btn btn-secondary btn-sm">Siguiente →</button>
                        </div>
                    </div>
                </div>

                <!-- Tipos de Reparación -->
                <div v-show="configuracionActiva === 'tipos'" class="card repair-panel" role="tabpanel" id="repair-panel-tipos" aria-labelledby="repair-tab-tipos">
                    <div class="card-header">
                        <h3>Tipos de Reparación</h3>
                        <button v-if="!editandoTipoId" @click="mostrarFormularioTipo = !mostrarFormularioTipo" class="btn btn-primary btn-sm">
                            {{ mostrarFormularioTipo ? 'Cancelar' : '+ Nuevo Tipo' }}
                        </button>
                    </div>

                    <div v-if="mostrarFormularioTipo && !editandoTipoId" class="form-group" style="background: var(--gray-100); padding: 1rem; border-radius: 0.375rem; margin-bottom: 1rem;">
                        <label>Nombre</label>
                        <input v-model="formularioTipo.nombre" type="text" placeholder="Ej: Cambio de Pantalla" required>
                        <label style="margin-top: 0.5rem;">Descripción (opcional)</label>
                        <textarea v-model="formularioTipo.descripcion" placeholder="Descripción"></textarea>
                        <div style="margin-top: 0.5rem;">
                            <button @click="guardarTipo" class="btn btn-success btn-sm">Guardar</button>
                            <button @click="mostrarFormularioTipo = false" class="btn btn-secondary btn-sm" style="margin-left: 0.5rem;">Cancelar</button>
                        </div>
                    </div>
                    
                    <div v-if="editandoTipoId" class="form-group" style="background: var(--yellow-100); padding: 1rem; border-radius: 0.375rem; margin-bottom: 1rem; border-left: 4px solid var(--warning);">
                        <h4 style="margin-top: 0;">Editar Tipo de Reparación</h4>
                        <label>Nombre</label>
                        <input v-model="formularioTipo.nombre" type="text" placeholder="Ej: Cambio de Pantalla" required>
                        <label style="margin-top: 0.5rem;">Descripción (opcional)</label>
                        <textarea v-model="formularioTipo.descripcion" placeholder="Descripción"></textarea>
                        <div style="margin-top: 0.5rem;">
                            <button @click="guardarEdicionTipo" class="btn btn-success btn-sm">Guardar Cambios</button>
                            <button @click="cancelarEdicionTipo" class="btn btn-secondary btn-sm" style="margin-left: 0.5rem;">Cancelar</button>
                        </div>
                    </div>

                    <table>
                        <thead>
                            <tr>
                                <th>Nombre</th>
                                <th>Descripción</th>
                                <th>Estado</th>
                                <th>Acciones</th>
                            </tr>
                        </thead>
                        <tbody>
                            <tr v-for="tipo in tipos" :key="tipo.id">
                                <td>{{ tipo.nombre }}</td>
                                <td>{{ tipo.descripcion || '-' }}</td>
                                <td><span :style="{color: tipo.is_active ? 'var(--success)' : 'var(--danger)'}">{{ tipo.is_active ? '✓' : '✗' }}</span></td>
                                <td>
                                    <button @click="iniciarEdicionTipo(tipo)" class="btn btn-primary btn-sm">Editar</button>
                                    <button @click="eliminarTipo(tipo.id)" class="btn btn-danger btn-sm" style="margin-left: 0.25rem;">Eliminar</button>
                                </td>
                            </tr>
                        </tbody>
                    </table>
                    
                    <!-- Paginación Tipos -->
                    <div style="display: flex; justify-content: center; gap: 1rem; margin-top: 1rem; align-items: center; flex-wrap: wrap;">
                        <div style="display: flex; gap: 0.5rem; align-items: center;">
                            <label style="font-size: 0.875rem; white-space: nowrap;">Mostrar:</label>
                            <select v-model.number="itemsPerPageTipos" @change="cambiarItemsPerPageTipos" style="padding: 0.375rem; border: 1px solid var(--gray-300); border-radius: 0.375rem;">
                                <option :value="5">5</option>
                                <option :value="10">10</option>
                                <option :value="15">15</option>
                                <option :value="20">20</option>
                            </select>
                        </div>
                        <div style="display: flex; gap: 0.5rem; align-items: center;">
                            <button @click="irAPaginaTipos(paginaTipos - 1)" :disabled="paginaTipos === 1" class="btn btn-secondary btn-sm">← Anterior</button>
                            <span style="min-width: 100px; text-align: center;">Página {{ paginaTipos }} de {{ totalPagesTipos }}</span>
                            <button @click="irAPaginaTipos(paginaTipos + 1)" :disabled="paginaTipos === totalPagesTipos" class="btn btn-secondary btn-sm">Siguiente →</button>
                        </div>
                    </div>
                </div>
            </div>

            <!-- Sección de Catálogo: Visible para todos (admin puede editar/eliminar) -->
            <div v-show="seccionActiva === 'catalogo'" class="card repair-panel" role="tabpanel" id="repair-panel-catalogo" aria-labelledby="repair-tab-catalogo">
                <div class="card-header">
                    <h3>Catálogo de Reparaciones</h3>
                    <button v-if="$root.puede('reparaciones', 'catalogo') && !editandoCatalogoId" @click="mostrarFormularioCatalogo = !mostrarFormularioCatalogo" class="btn btn-primary btn-sm">
                        {{ mostrarFormularioCatalogo ? 'Cancelar' : '+ Agregar al Catálogo' }}
                    </button>
                </div>

                <!-- Barra de búsqueda por modelo -->
                <div class="catalog-search-bar">
                    <div class="catalog-search-input">
                        <input 
                            v-model="searchModeloCatalogo"
                            @keyup.enter="buscarEnCatalogo"
                            type="text"
                            placeholder="🔍 Buscar por modelo..."
                        >
                    </div>
                    <div class="catalog-search-actions">
                        <button 
                            @click="buscarEnCatalogo"
                            class="btn btn-primary btn-sm"
                        >
                            Buscar
                        </button>
                        <button 
                            v-if="searchModeloCatalogo"
                            @click="searchModeloCatalogo = ''; buscarEnCatalogo()"
                            class="btn btn-secondary btn-sm"
                        >
                            Limpiar búsqueda
                        </button>
                    </div>
                </div>

                <div v-if="mostrarFormularioCatalogo && !editandoCatalogoId && $root.puede('reparaciones', 'catalogo')" class="form-group" style="background: var(--gray-100); padding: 1rem; border-radius: 0.375rem; margin-bottom: 1rem;">
                    <label>Marca</label>
                    <select v-model="formularioCatalogo.marca_id" @change="cargarModelosDeMarca" required>
                        <option value="">Selecciona una marca</option>
                        <option v-for="marca in marcasDisponibles" :key="marca.id" :value="marca.id">{{ marca.nombre }}</option>
                    </select>
                    <label style="margin-top: 0.5rem;">Modelo</label>
                    <select v-model="formularioCatalogo.modelo_id" required>
                        <option value="">Selecciona un modelo</option>
                        <option v-for="modelo in modelosFiltrados" :key="modelo.id" :value="modelo.id">{{ modelo.nombre }}</option>
                    </select>
                    <label style="margin-top: 0.5rem;">Tipo de Reparación</label>
                    <select v-model="formularioCatalogo.tipo_reparacion_id" required>
                        <option value="">Selecciona un tipo</option>
                        <option v-for="tipo in tipos" :key="tipo.id" :value="tipo.id">{{ tipo.nombre }}</option>
                    </select>
                    <label style="margin-top: 0.5rem;">Costo</label>
                    <input v-model="formularioCatalogo.costo" type="number" placeholder="Ej: 690" required>
                    <div style="margin-top: 0.5rem;">
                        <button @click="guardarCatalogo" class="btn btn-success btn-sm">Guardar</button>
                        <button @click="mostrarFormularioCatalogo = false" class="btn btn-secondary btn-sm" style="margin-left: 0.5rem;">Cancelar</button>
                    </div>
                </div>
                
                <div v-if="editandoCatalogoId && $root.puede('reparaciones', 'catalogo')" class="form-group" style="background: var(--yellow-100); padding: 1rem; border-radius: 0.375rem; margin-bottom: 1rem; border-left: 4px solid var(--warning);">
                    <h4 style="margin-top: 0;">Editar Catálogo</h4>
                    <label>Marca</label>
                    <select v-model="formularioCatalogo.marca_id" @change="cargarModelosDeMarca" required>
                        <option value="">Selecciona una marca</option>
                        <option v-for="marca in marcasDisponibles" :key="marca.id" :value="marca.id">{{ marca.nombre }}</option>
                    </select>
                    <label style="margin-top: 0.5rem;">Modelo</label>
                    <select v-model="formularioCatalogo.modelo_id" required>
                        <option value="">Selecciona un modelo</option>
                        <option v-for="modelo in modelosFiltrados" :key="modelo.id" :value="modelo.id">{{ modelo.nombre }}</option>
                    </select>
                    <label style="margin-top: 0.5rem;">Tipo de Reparación</label>
                    <select v-model="formularioCatalogo.tipo_reparacion_id" required>
                        <option value="">Selecciona un tipo</option>
                        <option v-for="tipo in tipos" :key="tipo.id" :value="tipo.id">{{ tipo.nombre }}</option>
                    </select>
                    <label style="margin-top: 0.5rem;">Costo</label>
                    <input v-model="formularioCatalogo.costo" type="number" placeholder="Ej: 690" required>
                    <div style="margin-top: 0.5rem;">
                        <button @click="guardarEdicionCatalogo" class="btn btn-success btn-sm">Guardar Cambios</button>
                        <button @click="cancelarEdicionCatalogo" class="btn btn-secondary btn-sm" style="margin-left: 0.5rem;">Cancelar</button>
                    </div>
                </div>

                <table>
                    <thead>
                        <tr>
                            <th>Marca</th>
                            <th>Modelo</th>
                            <th>Tipo de Reparación</th>
                            <th>Costo</th>
                            <th v-if="$root.puede('reparaciones', 'catalogo')">Acciones</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr v-for="item in catalogo" :key="item.id">
                            <td>{{ item.marca_nombre }}</td>
                            <td>{{ item.modelo_nombre }}</td>
                            <td>{{ item.tipo_reparacion_nombre }}</td>
                            <td>\${{ item.costo }}</td>
                            <td v-if="$root.puede('reparaciones', 'catalogo')">
                                <button @click="iniciarEdicionCatalogo(item)" class="btn btn-primary btn-sm">Editar</button>
                                <button @click="eliminarCatalogo(item.id)" class="btn btn-danger btn-sm" style="margin-left: 0.25rem;">Eliminar</button>
                            </td>
                        </tr>
                    </tbody>
                </table>
                
                <!-- Paginación Catálogo -->
                <div style="display: flex; justify-content: center; gap: 1rem; margin-top: 1rem; align-items: center; flex-wrap: wrap;">
                    <div style="display: flex; gap: 0.5rem; align-items: center;">
                        <label style="font-size: 0.875rem; white-space: nowrap;">Mostrar:</label>
                        <select v-model.number="itemsPerPageCatalogo" @change="cambiarItemsPerPageCatalogo" style="padding: 0.375rem; border: 1px solid var(--gray-300); border-radius: 0.375rem;">
                            <option :value="5">5</option>
                            <option :value="10">10</option>
                            <option :value="15">15</option>
                            <option :value="20">20</option>
                        </select>
                    </div>
                    <div style="display: flex; gap: 0.5rem; align-items: center;">
                        <button @click="irAPaginaCatalogo(paginaCatalogo - 1)" :disabled="paginaCatalogo === 1" class="btn btn-secondary btn-sm">← Anterior</button>
                        <span style="min-width: 100px; text-align: center;">Página {{ paginaCatalogo }} de {{ totalPagesCatalogo }}</span>
                        <button @click="irAPaginaCatalogo(paginaCatalogo + 1)" :disabled="paginaCatalogo === totalPagesCatalogo" class="btn btn-secondary btn-sm">Siguiente →</button>
                    </div>
                </div>
            </div>

            <!-- Sección para Empleados y Admin: Registro de Reparaciones -->
            <div v-show="seccionActiva === 'reparaciones'" class="card repair-panel" role="tabpanel" id="repair-panel-reparaciones" aria-labelledby="repair-tab-reparaciones">
                <div class="card-header">
                    <h3>{{ mostrarNuevaReparacion ? (editandoReparacionId ? 'Editar Reparación' : 'Nueva Reparación') : 'Listado de Reparaciones' }}</h3>
                    <div style="display: flex; gap: .5rem; flex-wrap: wrap;">
                        <button v-if="!mostrarNuevaReparacion" type="button" class="btn btn-secondary btn-sm"
                            @click="mostrarFiltrosReparaciones = !mostrarFiltrosReparaciones"
                            :aria-expanded="mostrarFiltrosReparaciones" aria-controls="repair-filtros"
                            style="display: inline-flex; align-items: center; gap: .5rem;">
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 4h16l-6 7v7l-4 2v-9z"/></svg>
                            {{ mostrarFiltrosReparaciones ? 'Ocultar filtros' : 'Filtros' }}
                        </button>
                        <button v-if="mostrarNuevaReparacion" @click="cerrarFormularioReparacion" class="btn btn-primary btn-sm" :disabled="guardandoReparacion">Ver Listado</button>
                        <button v-else-if="$root.puede('reparaciones', 'crear')" @click="nuevaReparacion" class="btn btn-primary btn-sm">+ Nueva Reparación</button>
                    </div>
                </div>

                <!-- Formulario Nueva Reparación -->
                <div v-if="mostrarNuevaReparacion" style="background: var(--gray-100); padding: 1rem; border-radius: 0.375rem; margin-bottom: 1rem;">
                    <div class="repair-form-grid">
                        <div class="form-group">
                            <label>Nombre del Cliente</label>
                            <input v-model="formularioReparacion.nombre_cliente" type="text" placeholder="Ej: Juan Pérez" required>
                        </div>
                        <div class="form-group">
                            <label>Teléfono</label>
                            <input v-model="formularioReparacion.telefono_cliente" type="tel" placeholder="Ej: 5551234567" maxlength="10" pattern="[0-9]+" @input="validarTelefono" required>
                            <small style="color: var(--gray-600);">Máximo 10 dígitos</small>
                        </div>
                        <div class="form-group">
                            <label>Marca</label>
                            <select :disabled="!!editandoReparacionId" v-model="formularioReparacion.marca_id" @change="formularioReparacion.modelo_nombre = ''" required>
                                <option value="">Selecciona una marca</option>
                                <option v-for="marca in marcasDisponibles" :key="marca.id" :value="marca.id">{{ marca.nombre }}</option>
                            </select>
                        </div>
                        <div class="form-group">
                            <label>Modelo</label>
                            <input v-model.trim="formularioReparacion.modelo_nombre" type="text" placeholder="Ej: G9 Play" required>
                        </div>
                        <div class="form-group">
                            <label>Tipo de Reparación</label>
                            <select :disabled="!!editandoReparacionId" v-model="formularioReparacion.tipo_reparacion_id" required>
                                <option value="">Selecciona un tipo</option>
                                <option v-for="tipo in tipos" :key="tipo.id" :value="tipo.id">{{ tipo.nombre }}</option>
                            </select>
                        </div>
                        <div class="form-group">
                            <label>Costo</label>
                            <input v-model="formularioReparacion.costo" type="number" placeholder="Ej: 690" required>
                        </div>
                        <div class="form-group" v-if="userRoleLocal === 'admin'">
                            <label>Sucursal *</label>
                            <select :disabled="!!editandoReparacionId" v-model="formularioReparacion.sucursal_id" required>
                                <option value="">Selecciona una sucursal</option>
                                <option v-for="sucursal in sucursales" :key="sucursal.id" :value="sucursal.id">{{ sucursal.nombre }}</option>
                            </select>
                        </div>
                        <div class="form-group" v-else>
                            <label>Sucursal</label>
                            <input type="text" :value="sucursalEmpleado" disabled style="background-color: var(--gray-200); color: var(--gray-600);">
                            <small style="color: var(--gray-600);">(Auto-asignada)</small>
                        </div>
                        <div class="form-group">
                            <label>Fecha</label>
                            <input v-model="formularioReparacion.fecha" type="date" required>
                        </div>
                        <div class="form-group"><label>Estado</label><select v-model="formularioReparacion.estado"><option v-for="(nombre, estado) in estadosReparacion" :key="estado" :value="estado" :disabled="estado === 'entregada' && !$root.puede('reparaciones', 'entregar')">{{ nombre }}</option></select></div>
                        <div class="form-group"><label>Técnico responsable</label><input v-model.trim="formularioReparacion.tecnico" maxlength="120" placeholder="Nombre del técnico"></div>
                        <div class="form-group"><label>Fecha prometida</label><input v-model="formularioReparacion.fecha_prometida" type="date"></div>
                        <div class="form-group"><label>Diagnóstico</label><textarea v-model="formularioReparacion.diagnostico" rows="3" maxlength="4000" placeholder="Falla encontrada y trabajo a realizar"></textarea></div>
                        <div class="form-group"><label>Anticipos / abonado acumulado</label><input v-model.number="formularioReparacion.anticipo" type="number" min="0" step="0.01" :max="formularioReparacion.costo"><small>Registra el total abonado por el cliente. Este seguimiento no genera una venta ni un movimiento de caja.</small></div>
                        <div class="form-group"><label>Saldo pendiente</label><strong>{{ monedaReparacion(Number(formularioReparacion.costo || 0) - Number(formularioReparacion.anticipo || 0)) }}</strong></div>
                    </div>
                    <div style="margin-top: 1rem; display: flex; gap: 0.5rem;">
                        <button v-if="$root.puede('reparaciones', 'crear') || $root.puede('reparaciones', 'editar')" @click="guardarReparacion" class="btn btn-success" :disabled="guardandoReparacion">{{ guardandoReparacion ? 'Guardando…' : 'Guardar Reparación' }}</button>
                        <button @click="cerrarFormularioReparacion" class="btn btn-secondary" :disabled="guardandoReparacion">Cancelar</button>
                    </div>
                </div>

                <details v-if="mostrarNuevaReparacion && historialReparacion.length" class="cash-expenses"><summary>Historial de cambios</summary><div v-for="(evento, i) in historialReparacion" :key="i" style="margin-top: 1rem;"><strong>{{ evento.usuario }} · {{ new Date(evento.fecha).toLocaleString('es-MX') }}</strong><p v-for="(cambio, campo) in evento.cambios" :key="campo">{{ campo }}: {{ cambio.antes || '—' }} → {{ cambio.despues || '—' }}</p></div></details>
                <!-- Listado de Reparaciones -->
                <div v-if="!mostrarNuevaReparacion">
                    <!-- Filtros -->
                    <div v-show="mostrarFiltrosReparaciones" id="repair-filtros" style="background: var(--gray-100); padding: 1rem; border-radius: 0.375rem; margin-bottom: 1rem;">
                        <h4>Filtros</h4>
                        <div class="form-group"><label>Estado</label><select v-model="filtroEstadoReparacion"><option value="">Todos</option><option v-for="(nombre, estado) in estadosReparacion" :key="estado" :value="estado">{{ nombre }}</option></select></div>
                        <label><input type="checkbox" v-model="filtroAtrasadas"> Solo atrasadas</label>
                        <div class="repair-filter-grid">
                            <div class="form-group">
                                <label>Desde</label>
                                <input v-model="filtroFechaInicio" type="date">
                            </div>
                            <div class="form-group">
                                <label>Hasta</label>
                                <input v-model="filtroFechaFin" type="date">
                            </div>
                            <div class="form-group" v-if="userRoleLocal === 'admin'">
                                <label>Sucursal</label>
                                <select v-model="filtroSucursal">
                                    <option value="">Todas las sucursales</option>
                                    <option v-for="sucursal in sucursales" :key="sucursal.id" :value="sucursal.id">{{ sucursal.nombre }}</option>
                                </select>
                            </div>
                            <div style="display: flex; gap: 0.5rem; align-items: flex-end;">
                                <button @click="aplicarFiltrosReparaciones" class="btn btn-primary btn-sm" style="min-width: 80px;">Filtrar</button>
                                <button @click="limpiarFiltrosReparaciones" class="btn btn-secondary btn-sm" style="min-width: 80px;">Limpiar</button>
                            </div>
                        </div>
                    </div>
                    
                    <table>
                        <thead>
                            <tr>
                                <th>Fecha</th>
                                <th>Cliente</th>
                                <th>Teléfono</th>
                                <th>Marca</th>
                                <th>Modelo</th>
                                <th>Tipo</th>
                                <th>Costo</th>
                                <th>Técnico / fecha prometida</th><th>Abonado / saldo</th><th>Estado</th>
                                <th>Acciones</th>
                            </tr>
                        </thead>
                        <tbody>
                            <tr v-for="rep in reparaciones" :key="rep.id">
                                <td>{{ rep.fecha }}</td>
                                <td>{{ rep.nombre_cliente }}</td>
                                <td>{{ rep.telefono_cliente }}</td>
                                <td>{{ rep.marca_nombre }}</td>
                                <td>{{ rep.modelo_nombre }}</td>
                                <td>{{ rep.tipo_reparacion_nombre }}</td>
                                <td>\${{ rep.costo }}</td>
                                <td>{{ rep.tecnico || 'Sin asignar' }}<br>{{ rep.fecha_prometida || 'Sin fecha' }}<strong v-if="rep.atrasada" style="color: var(--danger); display: block;">Atrasada</strong></td>
                                <td>Abonado: {{ monedaReparacion(rep.anticipo) }}<br>Saldo: {{ monedaReparacion(rep.saldo) }}</td>
                                <td>
                                    <select v-if="$root.puede('reparaciones', 'editar') || $root.puede('reparaciones', 'entregar')"
                                        :key="rep.id + '-' + revisionSelectorEstado" :value="rep.estado" @change="cambiarEstadoReparacion(rep, $event)"
                                        :disabled="!!cambiandoEstadoReparacion"
                                        :aria-label="'Estado de reparación de ' + rep.nombre_cliente"
                                        style="min-width: 180px; padding: .6rem .75rem; border: 1px solid var(--gray-300); border-radius: .5rem; background: white; color: var(--gray-800); font: inherit;">
                                        <option v-for="(nombre, estado) in estadosReparacion" :key="estado" :value="estado"
                                            :selected="estado === rep.estado" :disabled="estado !== rep.estado && !puedeCambiarEstadoReparacion(estado)">{{ nombre }}</option>
                                    </select>
                                    <span v-else>{{ estadosReparacion[rep.estado] || rep.estado }}</span>
                                    <small v-if="cambiandoEstadoReparacion === rep.id" role="status">Guardando…</small>
                                </td>
                                <td>
                                    <button v-if="$root.puede('reparaciones', 'editar')" @click="editarReparacion(rep)" class="btn btn-primary btn-sm" style="margin-left: 0.25rem;">Editar</button>
                                    <button v-if="($root.puede('reparaciones', 'eliminar')) && ($root.puede('reparaciones', 'eliminar'))" @click="eliminarReparacion(rep.id)" class="btn btn-danger btn-sm" style="margin-left: 0.25rem;">Eliminar</button>
                                </td>
                            </tr>
                        </tbody>
                    </table>
                    
                    <!-- Paginación Reparaciones -->
                    <div style=\"display: flex; justify-content: center; gap: 1rem; margin-top: 1rem; align-items: center; flex-wrap: wrap;\">
                        <div style=\"display: flex; gap: 0.5rem; align-items: center;\">
                            <label style=\"font-size: 0.875rem; white-space: nowrap;\">Mostrar:</label>
                            <select v-model.number=\"itemsPerPageReparaciones\" @change=\"cambiarItemsPerPageReparaciones\" style=\"padding: 0.375rem; border: 1px solid var(--gray-300); border-radius: 0.375rem;\">
                                <option :value=\"5\">5</option>
                                <option :value=\"10\">10</option>
                                <option :value=\"15\">15</option>
                                <option :value=\"20\">20</option>
                            </select>
                        </div>
                        <div style=\"display: flex; gap: 0.5rem; align-items: center;\">
                            <button @click=\"irAPaginaReparaciones(paginaReparaciones - 1)\" :disabled=\"paginaReparaciones === 1\" class=\"btn btn-secondary btn-sm\">← Anterior</button>
                            <span style=\"min-width: 150px; text-align: center;\">Página {{ paginaReparaciones }} de {{ totalPagesReparaciones }} (Total: {{ totalReparaciones }})</span>
                            <button @click=\"irAPaginaReparaciones(paginaReparaciones + 1)\" :disabled=\"paginaReparaciones === totalPagesReparaciones\" class=\"btn btn-secondary btn-sm\">Siguiente →</button>
                        </div>
                    </div>
                </div>
            </div>

            <div v-if="entregaReparacion" class="modal-overlay" @keydown.esc="cerrarEntregaReparacion">
                <section class="card" role="dialog" aria-modal="true" aria-labelledby="repair-delivery-title"
                    style="width: min(520px, 95vw); max-height: 90vh; overflow-y: auto; margin: auto;">
                    <div class="card-header"><h3 id="repair-delivery-title">Confirmar entrega</h3></div>
                    <p>{{ entregaReparacion.nombre_cliente }} · {{ entregaReparacion.modelo_nombre }}</p>
                    <p>Total: <strong>{{ monedaReparacion(entregaReparacion.costo) }}</strong></p>
                    <p>Abonado anteriormente: <strong>{{ monedaReparacion(entregaReparacion.anticipo) }}</strong></p>
                    <p>Saldo pendiente: <strong>{{ monedaReparacion(saldoEntregaReparacion) }}</strong></p>
                    <div v-if="saldoEntregaReparacion > 0" class="form-group">
                        <label for="repair-delivery-payment">Pago recibido ahora</label>
                        <input id="repair-delivery-payment" ref="pagoEntregaInput" v-model="pagoEntregaReparacion" type="number" min="0" step="0.01"
                            :max="saldoEntregaReparacion" :disabled="!!cambiandoEstadoReparacion" placeholder="0.00">
                        <small>Ingresa el importe exacto del saldo para liquidar la reparación.</small>
                    </div>
                    <p v-else class="alert alert-success">Reparación liquidada</p>
                    <p v-if="errorEntregaReparacion" class="alert alert-danger" role="alert">{{ errorEntregaReparacion }}</p>
                    <div style="display: flex; gap: .5rem; flex-wrap: wrap; margin-top: 1rem;">
                        <button ref="confirmarEntregaBtn" class="btn btn-success" :disabled="!!cambiandoEstadoReparacion" @click="confirmarEntregaReparacion">
                            {{ cambiandoEstadoReparacion ? 'Guardando…' : (saldoEntregaReparacion > 0 ? 'Registrar pago y entregar' : 'Confirmar entrega') }}
                        </button>
                        <button class="btn btn-secondary" :disabled="!!cambiandoEstadoReparacion" @click="cerrarEntregaReparacion">Cancelar</button>
                    </div>
                </section>
            </div>
            <!-- Modal de error/éxito -->
            <div v-if="mensaje" :class="['alert', mensaje.tipo === 'error' ? 'alert-danger' : 'alert-success']" style="position: fixed; top: 20px; right: 20px; width: 300px; z-index: 1000;">
                {{ mensaje.texto }}
                <button @click="mensaje = null" style="float: right; background: none; border: none; cursor: pointer; font-weight: bold;">✕</button>
            </div>
        </div>
    `,
    data() {
        return {
            seccionActiva: 'reparaciones',
            mostrarFiltrosReparaciones: false,
            cambiandoEstadoReparacion: null,
            revisionSelectorEstado: 0,
            entregaReparacion: null,
            pagoEntregaReparacion: '',
            errorEntregaReparacion: '',
            configuracionActiva: 'marcas',
            tabsConfiguracion: [
                { id: 'marcas', nombre: 'Marcas' },
                { id: 'modelos', nombre: 'Modelos' },
                { id: 'tipos', nombre: 'Tipos de reparación' }
            ],
            marcas: [],
            marcasDisponibles: [],
            modelos: [],
            tipos: [],
            catalogo: [],
            reparaciones: [],
            sucursales: [],
            
            mostrarFormularioMarca: false,
            mostrarFormularioModelo: false,
            mostrarFormularioTipo: false,
            mostrarFormularioCatalogo: false,
            mostrarNuevaReparacion: false,
            
            editandoMarcaId: null,
            editandoModeloId: null,
            editandoTipoId: null,
            editandoCatalogoId: null,
            
            formularioMarca: { nombre: '' },
            formularioModelo: { marca_id: '', nombre: '' },
            formularioTipo: { nombre: '', descripcion: '' },
            formularioCatalogo: { marca_id: '', modelo_id: '', tipo_reparacion_id: '', costo: '' },
            editandoReparacionId: null,
            guardandoReparacion: false,
            historialReparacion: [],
            estadosReparacion: { registrada: 'Registrada', diagnostico: 'En diagnóstico', esperando_refaccion: 'Esperando refacción', en_reparacion: 'En reparación', lista: 'Lista para entregar', entregada: 'Entregada', cancelada: 'Cancelada' },
            filtroEstadoReparacion: '',
            filtroAtrasadas: false,
            formularioReparacion: crearFormularioReparacionVacio(),

            // Paginación
            paginaMarcas: 1,
            paginaModelos: 1,
            paginaTipos: 1,
            paginaCatalogo: 1,
            paginaReparaciones: 1,
            itemsPerPageMarcas: 5,
            itemsPerPageModelos: 5,
            itemsPerPageTipos: 100,
            itemsPerPageCatalogo: 5,
            itemsPerPageReparaciones: 5,
            searchModeloCatalogo: '',
            totalPagesMarcas: 1,
            totalPagesModelos: 1,
            totalPagesTipos: 1,
            totalPagesCatalogo: 1,
            totalPagesReparaciones: 1,
            totalReparaciones: 0,
            
            // Filtros
            filtroFechaInicio: '',
            filtroFechaFin: '',
            filtroSucursal: '',
            
            modelosFiltrados: [],
            mensaje: null,
            userSucursal: null,
            userRoleLocal: null
        };
    },
    mounted() {
        console.log('ReparacionesView mounted - userRole:', this.userRole, 'token:', this.token ? 'present' : 'missing');
        
        // Si userRole está vacío, intenta leerlo del localStorage
        if (!this.userRole) {
            const user = localStorage.getItem('user');
            if (user) {
                try {
                    const userData = JSON.parse(user);
                    this.userRoleLocal = userData.role;
                    console.log('userRole cargado desde localStorage:', this.userRoleLocal);
                } catch (e) {
                    console.error('Error al parsear user del localStorage:', e);
                }
            }
        } else {
            this.userRoleLocal = this.userRole;
        }
        
        if (this.userRoleLocal === 'employee') {
            this.cargarPerfilEmpleado();
        }
        this.cargarDatos();
    },
    methods: {
        navegarTabsReparaciones(event, id, configuracion = false) {
            const tabs = configuracion ? this.tabsConfiguracion : this.tabsReparaciones;
            const index = tabs.findIndex(tab => tab.id === id);
            let next;
            if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
            else if (event.key === 'ArrowLeft') next = (index + tabs.length - 1) % tabs.length;
            else if (event.key === 'Home') next = 0;
            else if (event.key === 'End') next = tabs.length - 1;
            else return;
            event.preventDefault();
            this[configuracion ? 'configuracionActiva' : 'seccionActiva'] = tabs[next].id;
            event.currentTarget.parentElement.querySelectorAll('[role="tab"]')[next].focus();
        },
        monedaReparacion(valor) { return new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(valor || 0); },
        limpiarFormularioReparacion() {
            this.editandoReparacionId = null;
            this.historialReparacion = [];
            this.formularioReparacion = crearFormularioReparacionVacio();
        },
        nuevaReparacion() {
            this.seccionActiva = 'reparaciones';
            this.limpiarFormularioReparacion();
            this.mensaje = null;
            this.mostrarNuevaReparacion = true;
        },
        cerrarFormularioReparacion() {
            this.mostrarNuevaReparacion = false;
            this.limpiarFormularioReparacion();
        },
        async cargarPerfilEmpleado() {
            try {
                const headers = { Authorization: `Bearer ${this.token}` };
                const res = await axios.get(`/api/auth/profile`, { headers });
                this.userSucursal = res.data.sucursal_id;
            } catch (err) {
                console.error('Error al cargar perfil:', err);
            }
        },
        async cargarMarcasDisponibles(headers) {
            const res = await axios.get(`/api/reparaciones/marcas`, {
                params: { page: 1, per_page: 100 },
                headers
            });
            const marcas = res.data.marcas || [];
            const totalPages = res.data.pages || 1;

            if (totalPages > 1) {
                const pageRequests = [];
                for (let page = 2; page <= totalPages; page++) {
                    pageRequests.push(axios.get(`/api/reparaciones/marcas`, {
                        params: { page, per_page: 100 },
                        headers
                    }));
                }

                const pages = await Promise.all(pageRequests);
                pages.forEach(pageRes => {
                    marcas.push(...(pageRes.data.marcas || []));
                });
            }

            this.marcasDisponibles = marcas;
        },
        async cargarDatos() {
            try {
                const headers = { Authorization: `Bearer ${this.token}` };
                
                const [marcasRes, modelosRes, tiposRes, catalogoRes, reparacionesRes, sucursalesRes] = await Promise.all([
                    axios.get(`/api/reparaciones/marcas`, { 
                        params: { page: this.paginaMarcas, per_page: this.itemsPerPageMarcas },
                        headers 
                    }),
                    axios.get(`/api/reparaciones/modelos`, { 
                        params: { page: this.paginaModelos, per_page: this.itemsPerPageModelos },
                        headers 
                    }),
                    axios.get(`/api/reparaciones/tipos`, { 
                        params: { page: this.paginaTipos, per_page: this.itemsPerPageTipos },
                        headers 
                    }),
                    axios.get(`/api/reparaciones/catalogo`, { 
                        params: { 
                            page: this.paginaCatalogo, 
                            per_page: this.itemsPerPageCatalogo,
                            search: this.searchModeloCatalogo || undefined
                        },
                        headers 
                    }),
                    axios.get(`/api/reparaciones`, { 
                        params: { 
                            page: this.paginaReparaciones, 
                            per_page: this.itemsPerPageReparaciones,
                            fecha_inicio: this.filtroFechaInicio || undefined,
                            fecha_fin: this.filtroFechaFin || undefined,
                            estado: this.filtroEstadoReparacion || undefined,
                            atrasadas: this.filtroAtrasadas || undefined,
                            sucursal_id: this.filtroSucursal || undefined
                        },
                        headers 
                    }),
                    axios.get(`/api/admin/sucursales-publico`, { headers }),
                    this.cargarMarcasDisponibles(headers)
                ]);
                
                // Marcas
                this.marcas = marcasRes.data.marcas;
                this.totalPagesMarcas = marcasRes.data.pages;
                
                // Modelos
                this.modelos = modelosRes.data.modelos;
                this.totalPagesModelos = modelosRes.data.pages;
                
                // Tipos
                this.tipos = tiposRes.data.tipos;
                this.totalPagesTipos = tiposRes.data.pages;
                
                // Catálogo
                this.catalogo = catalogoRes.data.catalogo;
                this.totalPagesCatalogo = catalogoRes.data.pages;
                
                // Reparaciones
                this.reparaciones = reparacionesRes.data.reparaciones;
                this.totalPagesReparaciones = reparacionesRes.data.pages;
                this.totalReparaciones = reparacionesRes.data.total;
                
                // Sucursales
                this.sucursales = sucursalesRes.data;
            } catch (err) {
                this.mostrarMensaje('Error al cargar datos', 'error');
            }
        },
        irAPaginaMarcas(pagina) {
            if (pagina >= 1 && pagina <= this.totalPagesMarcas) {
                this.paginaMarcas = pagina;
                this.cargarDatos();
            }
        },
        irAPaginaModelos(pagina) {
            if (pagina >= 1 && pagina <= this.totalPagesModelos) {
                this.paginaModelos = pagina;
                this.cargarDatos();
            }
        },
        irAPaginaTipos(pagina) {
            if (pagina >= 1 && pagina <= this.totalPagesTipos) {
                this.paginaTipos = pagina;
                this.cargarDatos();
            }
        },
        irAPaginaCatalogo(pagina) {
            if (pagina >= 1 && pagina <= this.totalPagesCatalogo) {
                this.paginaCatalogo = pagina;
                this.cargarDatos();
            }
        },
        irAPaginaReparaciones(pagina) {
            if (pagina >= 1 && pagina <= this.totalPagesReparaciones) {
                this.paginaReparaciones = pagina;
                this.cargarDatos();
            }
        },
        cambiarItemsPerPageMarcas() {
            this.paginaMarcas = 1;
            this.cargarDatos();
        },
        cambiarItemsPerPageModelos() {
            this.paginaModelos = 1;
            this.cargarDatos();
        },
        cambiarItemsPerPageTipos() {
            this.paginaTipos = 1;
            this.cargarDatos();
        },
        cambiarItemsPerPageReparaciones() {
            this.paginaReparaciones = 1;
            this.cargarDatos();
        },
        aplicarFiltrosReparaciones() {
            this.paginaReparaciones = 1;
            this.cargarDatos();
        },
        limpiarFiltrosReparaciones() {
            this.filtroFechaInicio = '';
            this.filtroFechaFin = '';
            this.filtroSucursal = '';
            this.filtroEstadoReparacion = '';
            this.filtroAtrasadas = false;
            this.paginaReparaciones = 1;
            this.cargarDatos();
        },
        async guardarMarca() {
            if (!this.formularioMarca.nombre) return;
            try {
                const headers = { Authorization: `Bearer ${this.token}` };
                await axios.post(`/api/reparaciones/marcas`, this.formularioMarca, { headers });
                this.mostrarMensaje('Marca guardada', 'exito');
                this.formularioMarca = { nombre: '' };
                this.mostrarFormularioMarca = false;
                this.paginaMarcas = 1;
                this.cargarDatos();
            } catch (err) {
                this.mostrarMensaje(err.response?.data?.error || 'Error', 'error');
            }
        },
        iniciarEdicionMarca(marca) {
            this.editandoMarcaId = marca.id;
            this.formularioMarca = { nombre: marca.nombre };
        },
        async guardarEdicionMarca() {
            if (!this.formularioMarca.nombre) return;
            try {
                const headers = { Authorization: `Bearer ${this.token}` };
                await axios.put(`/api/reparaciones/marcas/${this.editandoMarcaId}`, this.formularioMarca, { headers });
                this.mostrarMensaje('Marca actualizada', 'exito');
                this.editandoMarcaId = null;
                this.formularioMarca = { nombre: '' };
                this.cargarDatos();
            } catch (err) {
                this.mostrarMensaje(err.response?.data?.error || 'Error', 'error');
            }
        },
        cancelarEdicionMarca() {
            this.editandoMarcaId = null;
            this.formularioMarca = { nombre: '' };
        },
        async guardarModelo() {
            if (!this.formularioModelo.marca_id || !this.formularioModelo.nombre) return;
            try {
                const headers = { Authorization: `Bearer ${this.token}` };
                await axios.post(`/api/reparaciones/modelos`, this.formularioModelo, { headers });
                this.mostrarMensaje('Modelo guardado', 'exito');
                this.formularioModelo = { marca_id: '', nombre: '' };
                this.mostrarFormularioModelo = false;
                this.paginaModelos = 1;
                this.cargarDatos();
            } catch (err) {
                this.mostrarMensaje(err.response?.data?.error || 'Error', 'error');
            }
        },
        iniciarEdicionModelo(modelo) {
            this.editandoModeloId = modelo.id;
            this.formularioModelo = { marca_id: modelo.marca_id, nombre: modelo.nombre };
        },
        async guardarEdicionModelo() {
            if (!this.formularioModelo.marca_id || !this.formularioModelo.nombre) return;
            try {
                const headers = { Authorization: `Bearer ${this.token}` };
                await axios.put(`/api/reparaciones/modelos/${this.editandoModeloId}`, this.formularioModelo, { headers });
                this.mostrarMensaje('Modelo actualizado', 'exito');
                this.editandoModeloId = null;
                this.formularioModelo = { marca_id: '', nombre: '' };
                this.cargarDatos();
            } catch (err) {
                this.mostrarMensaje(err.response?.data?.error || 'Error', 'error');
            }
        },
        cancelarEdicionModelo() {
            this.editandoModeloId = null;
            this.formularioModelo = { marca_id: '', nombre: '' };
        },
        async guardarTipo() {
            if (!this.formularioTipo.nombre) return;
            try {
                const headers = { Authorization: `Bearer ${this.token}` };
                await axios.post(`/api/reparaciones/tipos`, this.formularioTipo, { headers });
                this.mostrarMensaje('Tipo guardado', 'exito');
                this.formularioTipo = { nombre: '', descripcion: '' };
                this.mostrarFormularioTipo = false;
                this.paginaTipos = 1;
                this.cargarDatos();
            } catch (err) {
                this.mostrarMensaje(err.response?.data?.error || 'Error', 'error');
            }
        },
        iniciarEdicionTipo(tipo) {
            this.editandoTipoId = tipo.id;
            this.formularioTipo = { nombre: tipo.nombre, descripcion: tipo.descripcion || '' };
        },
        async guardarEdicionTipo() {
            if (!this.formularioTipo.nombre) return;
            try {
                const headers = { Authorization: `Bearer ${this.token}` };
                await axios.put(`/api/reparaciones/tipos/${this.editandoTipoId}`, this.formularioTipo, { headers });
                this.mostrarMensaje('Tipo actualizado', 'exito');
                this.editandoTipoId = null;
                this.formularioTipo = { nombre: '', descripcion: '' };
                this.cargarDatos();
            } catch (err) {
                this.mostrarMensaje(err.response?.data?.error || 'Error', 'error');
            }
        },
        cancelarEdicionTipo() {
            this.editandoTipoId = null;
            this.formularioTipo = { nombre: '', descripcion: '' };
        },
        async guardarCatalogo() {
            if (!this.formularioCatalogo.marca_id || !this.formularioCatalogo.modelo_id || !this.formularioCatalogo.tipo_reparacion_id || !this.formularioCatalogo.costo) return;
            try {
                const headers = { Authorization: `Bearer ${this.token}` };
                await axios.post(`/api/reparaciones/catalogo`, this.formularioCatalogo, { headers });
                this.mostrarMensaje('Catálogo guardado', 'exito');
                this.formularioCatalogo = { marca_id: '', modelo_id: '', tipo_reparacion_id: '', costo: '' };
                this.mostrarFormularioCatalogo = false;
                this.paginaCatalogo = 1;
                this.cargarDatos();
            } catch (err) {
                this.mostrarMensaje(err.response?.data?.error || 'Error', 'error');
            }
        },
        async iniciarEdicionCatalogo(item) {
            this.editandoCatalogoId = item.id;
            this.formularioCatalogo = { marca_id: item.marca_id, modelo_id: item.modelo_id, tipo_reparacion_id: item.tipo_reparacion_id, costo: item.costo };
            await this.cargarModelosDeMarca(false);
        },
        async guardarEdicionCatalogo() {
            if (!this.formularioCatalogo.marca_id || !this.formularioCatalogo.modelo_id || !this.formularioCatalogo.tipo_reparacion_id || !this.formularioCatalogo.costo) return;
            try {
                const headers = { Authorization: `Bearer ${this.token}` };
                await axios.put(`/api/reparaciones/catalogo/${this.editandoCatalogoId}`, this.formularioCatalogo, { headers });
                this.mostrarMensaje('Catálogo actualizado', 'exito');
                this.editandoCatalogoId = null;
                this.formularioCatalogo = { marca_id: '', modelo_id: '', tipo_reparacion_id: '', costo: '' };
                this.cargarDatos();
            } catch (err) {
                this.mostrarMensaje(err.response?.data?.error || 'Error', 'error');
            }
        },
        cancelarEdicionCatalogo() {
            this.editandoCatalogoId = null;
            this.formularioCatalogo = { marca_id: '', modelo_id: '', tipo_reparacion_id: '', costo: '' };
        },
        cambiarItemsPerPageCatalogo() {
            this.paginaCatalogo = 1;
            this.cargarDatos();
        },
        buscarEnCatalogo() {
            this.paginaCatalogo = 1;
            this.cargarDatos();
        },
        async guardarReparacion() {
            if (this.guardandoReparacion) return;
            if (!this.formularioReparacion.nombre_cliente || !this.formularioReparacion.marca_id || !this.formularioReparacion.modelo_nombre || !this.formularioReparacion.tipo_reparacion_id) return;
            
            // Validar que admin seleccione sucursal
            if (this.userRoleLocal === 'admin' && !this.formularioReparacion.sucursal_id) {
                this.mostrarMensaje('Admin debe seleccionar una sucursal', 'error');
                return;
            }
            
            this.guardandoReparacion = true;
            try {
                const headers = { Authorization: `Bearer ${this.token}` };
                const datos = { ...this.formularioReparacion };
                delete datos.modelo_id;
                
                // Si es empleado, usar su sucursal_id; si es admin, ya está en el formulario
                if (this.userRoleLocal === 'employee') {
                    const userRes = await axios.get(`/api/auth/profile`, { headers });
                    datos.sucursal_id = this.$root.userSucursal || userRes.data.sucursal_id;
                }
                
                // Buscar el costo en el catálogo si no está especificado
                if (!datos.costo || datos.costo === '') {
                    const catalogoItem = this.catalogo.find(cat => 
                        cat.marca_id === this.formularioReparacion.marca_id &&
                        cat.modelo_nombre?.toLowerCase() === this.formularioReparacion.modelo_nombre.toLowerCase() &&
                        cat.tipo_reparacion_id === this.formularioReparacion.tipo_reparacion_id
                    );
                    if (catalogoItem) {
                        datos.costo = catalogoItem.costo;
                    } else {
                        this.mostrarMensaje('No se encontró el costo en el catálogo. Por favor especifique el costo.', 'error');
                        return;
                    }
                }
                
                if (this.editandoReparacionId) {
                    await axios.put(`/api/reparaciones/${this.editandoReparacionId}`, datos, { headers });
                } else {
                    await axios.post(`/api/reparaciones`, datos, { headers });
                }
                this.cerrarFormularioReparacion();
                this.mostrarMensaje('Reparación guardada', 'exito');
                this.cargarDatos();
            } catch (err) {
                this.mostrarMensaje(err.response?.data?.error || 'Error', 'error');
            } finally {
                this.guardandoReparacion = false;
            }
        },
        cerrarEntregaReparacion() {
            if (this.cambiandoEstadoReparacion) return;
            this.entregaReparacion = null;
            this.pagoEntregaReparacion = '';
            this.errorEntregaReparacion = '';
            // Reconstruir el selector con el estado persistido, no la opción provisional.
            this.revisionSelectorEstado++;

        },
        async confirmarEntregaReparacion() {
            if (!this.entregaReparacion || this.cambiandoEstadoReparacion) return;
            const pago = this.saldoEntregaReparacion > 0 ? Number(this.pagoEntregaReparacion) : 0;
            if (!Number.isFinite(pago) || pago < 0 || Math.round(pago * 100) !== Math.round(this.saldoEntregaReparacion * 100)) {
                this.errorEntregaReparacion = 'El pago debe cubrir exactamente el saldo pendiente.';
                return;
            }
            this.cambiandoEstadoReparacion = this.entregaReparacion.id;
            this.errorEntregaReparacion = '';
            try {
                await axios.put('/api/reparaciones/' + this.entregaReparacion.id + '/entregar',
                    { pago_recibido: pago }, { headers: { Authorization: 'Bearer ' + this.token } });
                this.entregaReparacion = null;
                this.mostrarMensaje('Reparación liquidada y entregada', 'exito');
                await this.cargarDatos();
            } catch (err) {
                this.errorEntregaReparacion = err.response?.data?.error || 'No se pudo registrar la entrega. Revisa el saldo e intenta nuevamente.';
            } finally {
                this.cambiandoEstadoReparacion = null;
            }
        },
        puedeCambiarEstadoReparacion(estado) {
            return this.$root.puede('reparaciones', estado === 'entregada' ? 'entregar' : 'editar');
        },
        async cambiarEstadoReparacion(rep, event) {
            const estado = event.target.value;
            event.target.value = rep.estado;
            this.revisionSelectorEstado++;
            if (estado === rep.estado || this.cambiandoEstadoReparacion ||
                !this.estadosReparacion[estado] || !this.puedeCambiarEstadoReparacion(estado)) return;
            if (estado === 'entregada') {
                this.entregaReparacion = { ...rep };
                this.pagoEntregaReparacion = '';
                this.errorEntregaReparacion = '';
                this.$nextTick(() => (this.$refs.pagoEntregaInput || this.$refs.confirmarEntregaBtn)?.focus());
                return;
            }
            if (!confirm('¿Cambiar de ' + (this.estadosReparacion[rep.estado] || rep.estado) +
                ' a ' + this.estadosReparacion[estado] + ' la reparación de ' + rep.nombre_cliente + '?')) return;
            this.cambiandoEstadoReparacion = rep.id;
            try {
                const headers = { Authorization: `Bearer ${this.token}` };
                const entrega = estado === 'entregada';
                const res = await axios.put(`/api/reparaciones/${rep.id}${entrega ? '/entregar' : ''}`,
                    entrega ? {} : { estado }, { headers });
                Object.assign(rep, res.data);
                this.mostrarMensaje('Estado actualizado', 'exito');
                await this.cargarDatos();
            } catch (err) {
                this.mostrarMensaje(err.response?.data?.error || 'No se pudo actualizar el estado', 'error');
            } finally {
                this.cambiandoEstadoReparacion = null;
            }
        },
        async editarReparacion(rep) {
            this.seccionActiva = 'reparaciones';
            this.editandoReparacionId = rep.id;
            this.historialReparacion = rep.historial || [];
            this.formularioReparacion = {
                diagnostico: rep.diagnostico || '', tecnico: rep.tecnico || '', fecha_prometida: rep.fecha_prometida || '', anticipo: rep.anticipo || 0, estado: rep.estado,
                nombre_cliente: rep.nombre_cliente,
                telefono_cliente: rep.telefono_cliente,
                marca_id: rep.marca_id,
                modelo_nombre: rep.modelo_nombre,
                tipo_reparacion_id: rep.tipo_reparacion_id,
                costo: rep.costo,
                sucursal_id: rep.sucursal_id,
                fecha: rep.fecha
            };
            this.mostrarNuevaReparacion = true;
        },
        async cargarModelosPorMarca(marcaId) {
            if (!marcaId) {
                this.modelosFiltrados = [];
                return;
            }

            try {
                const headers = { Authorization: `Bearer ${this.token}` };
                const res = await axios.get(`/api/reparaciones/modelos`, {
                    params: { marca_id: marcaId, page: 1, per_page: 100 },
                    headers
                });
                const modelos = res.data.modelos || [];
                const totalPages = res.data.pages || 1;

                if (totalPages > 1) {
                    const pageRequests = [];
                    for (let page = 2; page <= totalPages; page++) {
                        pageRequests.push(axios.get(`/api/reparaciones/modelos`, {
                            params: { marca_id: marcaId, page, per_page: 100 },
                            headers
                        }));
                    }

                    const pages = await Promise.all(pageRequests);
                    pages.forEach(pageRes => {
                        modelos.push(...(pageRes.data.modelos || []));
                    });
                }

                this.modelosFiltrados = modelos;
            } catch (err) {
                this.modelosFiltrados = [];
                this.mostrarMensaje('Error al cargar modelos de la marca', 'error');
            }
        },
        async cargarModelosDeMarca(resetModelo = true) {
            if (resetModelo) {
                this.formularioCatalogo.modelo_id = '';
            }
            await this.cargarModelosPorMarca(this.formularioCatalogo.marca_id);
        },
        validarTelefono() {
            // Solo permite números y limita a 10 dígitos
            this.formularioReparacion.telefono_cliente = this.formularioReparacion.telefono_cliente
                .replace(/[^0-9]/g, '') // Elimina todo lo que no sea número
                .slice(0, 10); // Limita a 10 caracteres
        },
        async eliminarMarca(id) {
            if (confirm('¿Estás seguro?')) {
                try {
                    const headers = { Authorization: `Bearer ${this.token}` };
                    await axios.delete(`/api/reparaciones/marcas/${id}`, { headers });
                    this.mostrarMensaje('Marca eliminada', 'exito');
                    this.cargarDatos();
                } catch (err) {
                    this.mostrarMensaje(err.response?.data?.error || 'Error', 'error');
                }
            }
        },
        async eliminarModelo(id) {
            if (confirm('¿Estás seguro?')) {
                try {
                    const headers = { Authorization: `Bearer ${this.token}` };
                    await axios.delete(`/api/reparaciones/modelos/${id}`, { headers });
                    this.mostrarMensaje('Modelo eliminado', 'exito');
                    this.cargarDatos();
                } catch (err) {
                    this.mostrarMensaje(err.response?.data?.error || 'Error', 'error');
                }
            }
        },
        async eliminarTipo(id) {
            if (confirm('¿Estás seguro?')) {
                try {
                    const headers = { Authorization: `Bearer ${this.token}` };
                    await axios.delete(`/api/reparaciones/tipos/${id}`, { headers });
                    this.mostrarMensaje('Tipo eliminado', 'exito');
                    this.cargarDatos();
                } catch (err) {
                    this.mostrarMensaje(err.response?.data?.error || 'Error', 'error');
                }
            }
        },
        async eliminarCatalogo(id) {
            if (confirm('¿Estás seguro?')) {
                try {
                    const headers = { Authorization: `Bearer ${this.token}` };
                    await axios.delete(`/api/reparaciones/catalogo/${id}`, { headers });
                    this.mostrarMensaje('Catálogo eliminado', 'exito');
                    this.cargarDatos();
                } catch (err) {
                    this.mostrarMensaje(err.response?.data?.error || 'Error', 'error');
                }
            }
        },
        async eliminarReparacion(id) {
            if (confirm('¿Estás seguro de que deseas eliminar esta reparación?')) {
                try {
                    const headers = { Authorization: `Bearer ${this.token}` };
                    await axios.delete(`/api/reparaciones/${id}`, { headers });
                    this.mostrarMensaje('Reparación eliminada', 'exito');
                    this.cargarDatos();
                } catch (err) {
                    this.mostrarMensaje(err.response?.data?.error || 'Error', 'error');
                }
            }
        },
        mostrarMensaje(texto, tipo) {
            this.mensaje = { texto, tipo };
            setTimeout(() => { this.mensaje = null; }, 3000);
        }
    },
    computed: {
        saldoEntregaReparacion() {
            if (!this.entregaReparacion) return 0;
            return Math.max(0, Math.round((Number(this.entregaReparacion.costo || 0) - Number(this.entregaReparacion.anticipo || 0)) * 100) / 100);
        },
        tabsReparaciones() {
            const tabs = [
                { id: 'reparaciones', nombre: 'Reparaciones' },
                { id: 'catalogo', nombre: 'Catálogo de precios' }
            ];
            if (this.$root.puede('reparaciones', 'catalogo')) {
                tabs.push({ id: 'configuracion', nombre: 'Configuración' });
            }
            return tabs;
        },
        sucursalEmpleado() {
            if (this.userSucursal) {
                const sucursal = this.sucursales.find(s => s.id === this.userSucursal);
                return sucursal ? sucursal.nombre : 'Desconocida';
            }
            return 'Cargando...';
        }
    }
};
// ============= COMPONENTE: AYUDA =============
const AyudaView = {
    props: {
        apiUrl: String,
        token: String,
        userRole: String
    },
    template: `
        <div style="padding: 1rem;">
            <h2 style="margin-bottom: 1.5rem;">📞 Centro de Ayuda</h2>
            
            <!-- Tabs -->
            <div class="tabs" style="display: flex; gap: 0.5rem; border-bottom: 2px solid var(--gray-300); margin-bottom: 2rem;">
                
                <button 
                    @click="tabActiva = 'ayuda-general'"
                    :class="['btn', 'btn-sm', tabActiva === 'ayuda-general' ? 'btn-primary' : 'btn-secondary']"
                >
                    ⚙️ Ayuda General
                </button>
            </div>
            
            <!-- Tab: Compatibilidad -->
            <div v-if="tabActiva === 'compatibilidad'">
                <compatibilidad-view 
                    :apiUrl="apiUrl" 
                    :token="token"
                    :userRole="userRole"
                ></compatibilidad-view>
            </div>
            
            <!-- Tab: Ayuda General -->
            <div v-if="tabActiva === 'ayuda-general'">
                <div class="card">
                    <h3>¿Necesitas Ayuda?</h3>
                    <p style="color: var(--gray-600); margin-bottom: 1.5rem;">
                        Cuéntanos qué problema tienes y nuestra IA te brindará una solución personalizada.
                    </p>
                    
                    <!-- Formulario de Ayuda -->
                    <div class="form-group" style="background: var(--gray-100); padding: 1rem; border-radius: 0.375rem; margin-bottom: 1.5rem;">
                        <!-- Modelo -->
                        <label>Modelo del Dispositivo *</label>
                        <input 
                            v-model="formulario.modelo" 
                            type="text" 
                            placeholder="ej: iPhone 13, Samsung Galaxy S21, Motorola G9, etc."
                            required
                        />
                        
                        <!-- Versión del SO (Opcional) -->
                        <label style="margin-top: 1rem;">Versión del SO (Opcional)</label>
                        <input 
                            v-model="formulario.version_so" 
                            type="text" 
                            placeholder="ej: iOS 17, Android 13"
                        />
                        <small style="color: var(--gray-500);">Si no especificas, usaremos la última versión disponible</small>
                        
                        <!-- Categoría -->
                        <label style="margin-top: 1rem;">¿Cuál es tu problema? *</label>
                        <select v-model="formulario.categoria" required>
                            <option value="">-- Selecciona una opción --</option>
                            <option value="formateo">Formateo del dispositivo</option>
                            <option value="gmail">Creación de cuenta Gmail</option>
                            <option value="icloud">Creación de cuenta iCloud</option>
                            <option value="bateria">Revisión de estado de batería</option>
                            <option value="otro">Otro (especificar)</option>
                        </select>
                        
                        <!-- Campo de texto para "Otro" -->
                        <div v-if="formulario.categoria === 'otro'" style="margin-top: 1rem;">
                            <label>Describe tu problema</label>
                            <textarea 
                                v-model="formulario.requerimiento_especifico" 
                                placeholder="Describe el problema específico que tienes..."
                                style="height: 100px;"
                                required
                            ></textarea>
                        </div>
                        
                        <!-- Botones -->
                        <div style="margin-top: 1.5rem; display: flex; gap: 0.5rem;">
                            <button 
                                @click="obtenerAyuda" 
                                class="btn btn-primary"
                                :disabled="!formulario.modelo || !formulario.categoria || cargandoAyuda"
                            >
                                {{ cargandoAyuda ? '🔄 Obteniendo solución...' : '🤖 Obtener Solución' }}
                            </button>
                            <button @click="limpiarFormulario" class="btn btn-secondary">Limpiar</button>
                        </div>
                    </div>
                    
                    <!-- Mensaje de error -->
                    <div v-if="errorAyuda" class="alert alert-danger" style="margin-bottom: 1rem;">
                        <strong>❌ Error:</strong> {{ errorAyuda }}
                    </div>
                    
                    <!-- Respuesta de la IA -->
                    <div v-if="respuestaIA" class="card" style="background: var(--gray-50); border-left: 4px solid var(--success); margin-top: 1.5rem;">
                        <h4 style="margin-top: 0;">💡 Solución Sugerida</h4>
                        <div v-html="respuestaFormateada" style="line-height: 1.8; color: var(--gray-700);"></div>
                        <button @click="copiarRespuesta" class="btn btn-sm btn-secondary" style="margin-top: 1rem;">
                            📋 Copiar Respuesta
                        </button>
                    </div>
                </div>
            </div>
        </div>
    `,
    data() {
        return {
            tabActiva: 'compatibilidad',
            formulario: {
                modelo: '',
                version_so: '',
                categoria: '',
                requerimiento_especifico: ''
            },
            respuestaIA: '',
            cargandoAyuda: false,
            errorAyuda: ''
        };
    },
    computed: {
        apiUrlFinal() {
            return this.apiUrl || window.location.origin;
        },
        respuestaFormateada() {
            if (!this.respuestaIA) return '';
            // Convertir saltos de línea a <br> y negritas
            return this.respuestaIA
                .replace(/\n/g, '<br>')
                .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
                .replace(/\*(.*?)\*/g, '<em>$1</em>');
        }
    },
    methods: {
        async obtenerAyuda() {
            this.errorAyuda = '';
            this.respuestaIA = '';
            
            // Validar campos requeridos
            if (!this.formulario.modelo || !this.formulario.categoria) {
                this.errorAyuda = 'Por favor completa todos los campos requeridos';
                return;
            }
            
            // Si es "Otro", validar que haya especificación
            if (this.formulario.categoria === 'otro' && !this.formulario.requerimiento_especifico) {
                this.errorAyuda = 'Por favor describe tu problema específico';
                return;
            }
            
            this.cargandoAyuda = true;
            
            try {
                const headers = { Authorization: `Bearer ${this.token}` };
                
                const response = await axios.post(
                    `${this.apiUrlFinal}/api/ayuda/obtener-solucion`,
                    {
                        modelo: this.formulario.modelo,
                        version_so: this.formulario.version_so || '',
                        categoria: this.formulario.categoria,
                        requerimiento_especifico: this.formulario.requerimiento_especifico || ''
                    },
                    { headers }
                );
                
                this.respuestaIA = response.data.solucion;
            } catch (error) {
                console.error('Error al obtener ayuda:', error);
                this.errorAyuda = error.response?.data?.error || 'Error al conectar con IA. Intenta nuevamente.';
            } finally {
                this.cargandoAyuda = false;
            }
        },
        
        limpiarFormulario() {
            this.formulario = {
                modelo: '',
                version_so: '',
                categoria: '',
                requerimiento_especifico: ''
            };
            this.respuestaIA = '';
            this.errorAyuda = '';
        },
        
        copiarRespuesta() {
            const texto = this.respuestaIA;
            navigator.clipboard.writeText(texto).then(() => {
                alert('✓ Respuesta copiada al portapapeles');
            }).catch(() => {
                alert('No se pudo copiar. Intenta manualmente.');
            });
        }
    }
};


const CostosView = {
    props: ['token', 'userRole'],
    data() { return { tab:'revision', reglas:[], historial:[], revision:null, editor:null, formCosto:{costo:'',motivo:''}, reglaForm:null, filtro:'cambios', busqueda:'', pagina:1, ocupado:false, procesando:false, detener:false, viva:true, error:'', mensaje:'' }; },
    computed: {
        resumen(){return this.revision?.resumen||{};},
        procesados(){return Math.max(0,(this.revision?.total||0)-(this.resumen.sin_revisar||0));},
        porcentaje(){return this.revision?.total?Math.round(this.procesados/this.revision.total*100):0;},
        filtradas(){const q=this.busqueda.trim().toLocaleLowerCase();return (this.revision?.filas||[]).filter(f=>(this.filtro==='todos'||(this.filtro==='cambios'?!['conservado','aplicado'].includes(f.estado):f.estado===this.filtro))&&(!q||[f.codigo,f.nombre,f.categoria,f.subcategoria].join(' ').toLocaleLowerCase().includes(q)));},
        paginas(){return Math.max(1,Math.ceil(this.filtradas.length/50));},
        visibles(){return this.filtradas.slice((Math.min(this.pagina,this.paginas)-1)*50,Math.min(this.pagina,this.paginas)*50);}
    },
    watch:{filtro(){this.pagina=1;},busqueda(){this.pagina=1;}},
    methods:{
        async pedir(path,body,method='post'){const config={headers:{Authorization:'Bearer '+this.token}};const r=body===undefined?await axios.get('/api/costos'+path,config):await axios[method]('/api/costos'+path,body,config);return r.data;},
        fallo(e){this.error=e.response?.data?.error||'No se pudo completar la operación.';},
        async iniciar(){if(this.userRole!=='admin')return;this.ocupado=true;try{[this.reglas,this.historial]=await Promise.all([this.pedir('/reglas'),this.pedir('/revisiones')]);if(this.historial.length)this.revision=await this.pedir('/revisiones/'+this.historial[0].id);}catch(e){this.fallo(e);}finally{this.ocupado=false;}},
        async nueva(){this.ocupado=true;this.error='';this.mensaje='';try{this.revision=await this.pedir('/revisiones',{});this.historial=await this.pedir('/revisiones');this.editor=null;this.pagina=1;}catch(e){this.fallo(e);}finally{this.ocupado=false;}},
        async cargar(id){if(!id)return;this.ocupado=true;this.error='';try{this.revision=await this.pedir('/revisiones/'+id);this.editor=null;this.pagina=1;}catch(e){this.fallo(e);}finally{this.ocupado=false;}},
        async continuar(){if(this.procesando||this.ocupado||!this.revision)return;this.procesando=true;this.detener=false;this.error='';this.mensaje='';try{while(this.viva&&!this.detener&&this.resumen.sin_revisar){const result=await this.pedir('/revisiones/'+this.revision.id+'/procesar',{});if(!this.viva)return;this.revision=result;}if(this.viva)this.mensaje=this.detener?'Revisión pausada. El avance está guardado.':'Revisión lista. Revisa los costos antes de aplicar.';}catch(e){if(this.viva)this.fallo(e);}finally{this.procesando=false;}},
        editar(f){this.editor=f;this.formCosto={costo:f.costo_propuesto??f.costo_actual??'',motivo:''};this.$nextTick(()=>this.$refs.editor?.scrollIntoView({behavior:'smooth',block:'center'}));},
        async modificar(accion,data){this.ocupado=true;this.error='';this.mensaje='';try{const antes=this.resumen.aplicado||0;this.revision=await this.pedir('/revisiones/'+this.revision.id+'/'+accion,{version:this.revision.version,...data});this.editor=null;this.mensaje=accion==='aplicar'?((this.resumen.aplicado||0)-antes)+' costos aplicados.':'Propuesta guardada. El costo se actualizará al aplicar cambios.';}catch(e){this.fallo(e);}finally{this.ocupado=false;}},
        nuevaRegla(){this.reglaForm={nombre:'',criterio:'',costo:'',activa:true};},
        async guardarRegla(){this.ocupado=true;this.error='';try{const f=this.reglaForm;await this.pedir('/reglas'+(f.id?'/'+f.id:''),f,f.id?'put':'post');this.reglas=await this.pedir('/reglas');this.reglaForm=null;this.mensaje='Regla guardada. Los costos ya asignados no cambian; inicia una nueva revisión para usarla.';}catch(e){this.fallo(e);}finally{this.ocupado=false;}},
        moneda(v){return v===null||v===undefined?'Sin costo':new Intl.NumberFormat('es-MX',{style:'currency',currency:'MXN'}).format(v);},
        fecha(v){return new Intl.DateTimeFormat('es-MX',{dateStyle:'medium',timeStyle:'short',timeZone:'America/Mexico_City'}).format(new Date(v));},
        estado(v){return {sin_revisar:'Sin revisar',pendiente:'Pendiente',listo:'Listo para aplicar',conservado:'Costo conservado',aplicado:'Aplicado'}[v]||v;}
    },
    mounted(){this.iniciar();},beforeUnmount(){this.viva=false;this.detener=true;},
    template:`<section class="costos-admin" v-if="userRole === 'admin'">
        <div class="card-header"><div><h2>Costos de compra</h2><p class="cash-register-help">Costos unitarios globales y estimados. Exclusivo de administradores.</p></div></div>
        <p v-if="error" class="alert alert-danger" role="alert">{{ error }}</p><p v-if="mensaje" class="alert alert-success" role="status">{{ mensaje }}</p>
        <div class="reportes-tabs"><button :class="{activo:tab==='revision'}" @click="tab='revision'">Revisar costos de productos</button><button :class="{activo:tab==='reglas'}" @click="tab='reglas'">Reglas de costo</button></div>
        <section v-if="tab==='reglas'">
            <div class="card"><div class="card-header"><h3>Importes autorizados</h3><button class="btn btn-primary" @click="nuevaRegla" :disabled="ocupado">Nueva regla</button></div><p>Los importes se capturan manualmente. La revisión solo identifica qué regla corresponde a cada artículo.</p>
                <div class="costos-scroll"><table><thead><tr><th>Regla</th><th>Criterio</th><th>Costo unitario</th><th>Estado</th><th></th></tr></thead><tbody><tr v-for="r in reglas" :key="r.id"><td>{{ r.nombre }}</td><td>{{ r.criterio }}</td><td>{{ moneda(r.costo) }}</td><td>{{ r.activa?'Activa':'Inactiva' }}</td><td><button class="btn btn-secondary" @click="reglaForm={...r}" :disabled="ocupado">Editar</button></td></tr></tbody></table></div>
            </div>
            <form v-if="reglaForm" class="card" @submit.prevent="guardarRegla"><h3>{{ reglaForm.id?'Editar regla':'Nueva regla' }}</h3><fieldset :disabled="ocupado" class="costos-form"><label>Nombre<input v-model="reglaForm.nombre" maxlength="120" required></label><label>Costo unitario<input type="number" min="0" max="99999999.99" step="0.01" v-model="reglaForm.costo" required></label><label class="costos-ancho">Criterio de identificación<textarea v-model="reglaForm.criterio" maxlength="1500" required placeholder="Indica artículo, variante, marca o potencia y qué casos se excluyen"></textarea></label><label class="costos-check"><input type="checkbox" v-model="reglaForm.activa"> Regla activa</label><div class="costos-acciones"><button class="btn btn-primary" type="submit">Guardar regla</button><button class="btn btn-secondary" type="button" @click="reglaForm=null">Cancelar</button></div></fieldset></form>
        </section>
        <section v-else>
            <div class="card"><div class="card-header"><h3>Revisión del catálogo</h3><button class="btn btn-primary" @click="nueva" :disabled="ocupado||procesando">Nueva revisión</button></div><p>Se revisan los productos sin costo, incluidos los inactivos. Los costos existentes se conservan, salvo que los edites expresamente. No se modifica precio de venta, nombre, categoría ni inventario.</p>
                <div v-if="historial.length" class="costos-form"><label>Revisión guardada<select :value="revision?.id||''" @change="cargar($event.target.value)" :disabled="ocupado||procesando"><option v-for="r in historial" :key="r.id" :value="r.id">{{ fecha(r.fecha) }} · {{ r.total }} productos</option></select></label><button class="btn btn-secondary" @click="cargar(revision.id)" :disabled="!revision||ocupado||procesando">Actualizar</button></div>
                <template v-if="revision"><div class="reclasificacion-progreso" aria-live="polite">
                    <strong>{{ procesados }} de {{ revision.total }} productos revisados o conservados · {{ porcentaje }}%</strong>
                    <progress :value="procesados" :max="revision.total || 1" aria-label="Progreso de la revisión de costos"></progress>
                    <span v-if="procesando">Revisando... Cada lote se guarda automáticamente.</span>
                    <span v-else-if="revision.ocupado">Hay un lote en proceso. Actualiza en un momento.</span>
                </div><div class="costos-resumen"><span>{{ resumen.sin_revisar||0 }} sin revisar</span><span>{{ resumen.listo||0 }} listos</span><span>{{ resumen.pendiente||0 }} pendientes</span><span>{{ resumen.conservado||0 }} conservados</span><span>{{ resumen.aplicado||0 }} aplicados</span></div><div class="costos-acciones"><button v-if="resumen.sin_revisar&&!procesando" class="btn btn-primary" @click="continuar" :disabled="ocupado||revision.ocupado">Revisar pendientes</button><button v-if="procesando" class="btn btn-secondary" @click="detener=true" :disabled="detener">{{ detener?'Pausando…':'Pausar' }}</button><button class="btn btn-success" @click="modificar('aplicar',{})" :disabled="ocupado||procesando||revision.ocupado||!resumen.listo">Aplicar cambios ({{ resumen.listo||0 }})</button></div><p class="cash-register-help">Los casos ambiguos se aplican únicamente después de capturar y guardar su costo manual. Si una regla cambia, las propuestas anteriores deben revisarse nuevamente.</p></template>
            </div>
            <form v-if="editor" ref="editor" class="card" @submit.prevent="modificar('editar',{producto_id:editor.id,...formCosto})"><h3>Editar costo: {{ editor.nombre }}</h3><p>{{ editor.codigo }} · Actual: {{ moneda(editor.costo_actual) }}</p><fieldset class="costos-form" :disabled="ocupado||procesando"><label>Costo unitario propuesto<input type="number" min="0" max="99999999.99" step="0.01" v-model="formCosto.costo" required></label><label>Motivo o fuente<input v-model="formCosto.motivo" maxlength="500" placeholder="Ej.: factura del proveedor o costo promedio" required></label><div class="costos-acciones"><button class="btn btn-primary" type="submit">Guardar propuesta</button><button class="btn btn-secondary" type="button" @click="editor=null">Cancelar</button></div></fieldset></form>
            <div v-if="revision" class="card"><div class="costos-form"><label>Buscar<input v-model="busqueda" placeholder="Producto, código o categoría"></label><label>Mostrar<select v-model="filtro"><option value="cambios">Cambios y pendientes</option><option value="todos">Todos</option><option v-for="v in ['sin_revisar','pendiente','listo','conservado','aplicado']" :value="v" :key="v">{{ estado(v) }}</option></select></label></div><div class="costos-scroll"><table><thead><tr><th>Producto</th><th>Clasificación</th><th>Costo actual</th><th>Costo propuesto</th><th>Estado / motivo</th><th></th></tr></thead><tbody><tr v-for="f in visibles" :key="f.id"><td><strong>{{ f.nombre }}</strong><small>{{ f.codigo }}</small></td><td>{{ f.categoria }}<small>{{ f.subcategoria }}</small></td><td>{{ moneda(f.costo_actual) }}</td><td><strong>{{ moneda(f.costo_propuesto) }}</strong><small>{{ f.regla?.nombre|| (f.editada?'Captura manual':'') }}</small></td><td>{{ estado(f.estado) }}<small>{{ f.motivo }}</small><small v-if="f.aplicado_en">{{ fecha(f.aplicado_en) }}</small></td><td><button v-if="f.estado!=='aplicado'" class="btn btn-secondary" @click="editar(f)" :disabled="ocupado||procesando||revision.ocupado">Editar costo</button></td></tr></tbody></table></div><p v-if="!filtradas.length">No hay productos con este filtro.</p><div class="costos-acciones"><button class="btn btn-secondary" @click="pagina=Math.max(1,Math.min(pagina,paginas)-1)" :disabled="pagina<=1">Anterior</button><span>{{ filtradas.length }} productos · Página {{ Math.min(pagina,paginas) }} de {{ paginas }}</span><button class="btn btn-secondary" @click="pagina++" :disabled="pagina>=paginas">Siguiente</button></div></div>
        </section>
    </section>`
};

const ReporteUtilidadView = {
    props:['token','userRole'],
    data(){const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Mexico_City',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());const p=Object.fromEntries(parts.map(x=>[x.type,x.value]));const hoy=[p.year,p.month,p.day].join('-');return {desde:hoy.slice(0,7)+'-01',hasta:hoy,sucursal:'',agrupar:'producto',sucursales:[],reporte:null,cargando:false,error:''};},
    methods:{
        moneda(v){return v===null?'Sin determinar':new Intl.NumberFormat('es-MX',{style:'currency',currency:'MXN'}).format(v);},
        async generar(){if(this.userRole!=='admin'||this.cargando)return;this.cargando=true;this.error='';this.reporte=null;try{const r=await axios.get('/api/costos/utilidad',{headers:{Authorization:'Bearer '+this.token},params:{fecha_inicio:this.desde,fecha_fin:this.hasta,sucursal_id:this.sucursal||undefined,agrupar:this.agrupar}});this.reporte=r.data;}catch(e){this.error=e.response?.data?.error||'No se pudo generar el reporte.';}finally{this.cargando=false;}}
    },
    async mounted(){if(this.userRole!=='admin')return;try{const r=await axios.get('/api/admin/sucursales-publico',{headers:{Authorization:'Bearer '+this.token}});this.sucursales=r.data;}catch(e){this.error='No se pudieron cargar las sucursales.';}},
    template:`<section v-if="userRole==='admin'" class="card costos-admin"><div class="card-header"><h3>Utilidad bruta estimada</h3><span class="costos-privado">Solo admin</span></div><p class="cash-register-help">Importe vendido menos costo de productos, descontando devoluciones de esas ventas. No incluye renta, sueldos, comisiones ni otros gastos. Se usa el importe de venta registrado sin sumar nuevamente impuestos.</p><form class="costos-form" @submit.prevent="generar"><label>Desde<input type="date" v-model="desde" required :disabled="cargando"></label><label>Hasta<input type="date" v-model="hasta" required :disabled="cargando"></label><label>Sucursal<select v-model="sucursal" :disabled="cargando"><option value="">Todas las sucursales</option><option v-for="s in sucursales" :value="s.id" :key="s.id">{{ s.nombre }}</option></select></label><label>Agrupar por<select v-model="agrupar" :disabled="cargando"><option value="producto">Producto</option><option value="categoria">Categoría</option><option value="sucursal">Sucursal</option></select></label><button type="submit" class="btn btn-primary" :disabled="cargando">{{ cargando?'Generando…':'Generar reporte' }}</button></form><p v-if="error" class="alert alert-danger">{{ error }}</p>
        <template v-if="reporte"><p>Periodo: {{ reporte.fecha_inicio }} al {{ reporte.fecha_fin }} · Fecha CDMX</p><div class="costos-indicadores"><article><span>Ventas netas</span><strong>{{ moneda(reporte.resumen.ventas) }}</strong><small>{{ reporte.resumen.unidades }} unidades</small></article><article><span>Costo conocido</span><strong>{{ moneda(reporte.resumen.costo) }}</strong></article><article><span>{{ reporte.resumen.unidades_sin_costo?'Utilidad parcial (ventas con costo)':'Utilidad bruta estimada' }}</span><strong>{{ moneda(reporte.resumen.utilidad_con_costo) }}</strong><small>Margen sobre ventas con costo: {{ reporte.resumen.margen===null?'No aplica':reporte.resumen.margen+'%' }}</small></article></div>
        <p v-if="reporte.resumen.unidades_sin_costo" class="alert alert-warning">{{ reporte.resumen.unidades_sin_costo }} unidades no tienen costo. Sus ventas suman {{ moneda(reporte.resumen.ventas-reporte.resumen.ventas_con_costo) }} y están excluidas de la utilidad. No se consideran ganancia completa.</p><p class="cash-register-help">{{ reporte.resumen.unidades_costo_guardado }} unidades usan el costo guardado al vender. {{ reporte.resumen.unidades_estimadas }} unidades usan el costo actual como estimación histórica. Los cambios de costo no alteran las instantáneas de ventas nuevas. Las devoluciones se descuentan de la venta original, incluso si se registraron después.</p><div class="costos-scroll"><table><thead><tr><th>{{ reporte.agrupar }}</th><th>Unidades netas</th><th>Venta neta</th><th>Costo conocido</th><th>Utilidad con costo</th><th>Sin costo</th><th>Costo histórico estimado</th></tr></thead><tbody><tr v-for="f in reporte.filas" :key="f.id"><td><strong>{{ f.nombre }}</strong><small v-if="f.codigo">{{ f.codigo }}</small></td><td>{{ f.unidades }}</td><td>{{ moneda(f.ventas) }}</td><td>{{ moneda(f.costo) }}</td><td>{{ moneda(f.utilidad_con_costo) }}<small v-if="f.unidades_sin_costo">Parcial</small></td><td>{{ f.unidades_sin_costo }} unidades</td><td>{{ f.unidades_estimadas }} unidades</td></tr></tbody></table></div><p v-if="!reporte.filas.length">No hay ventas netas en el periodo seleccionado.</p></template></section>`
};

const ReporteCategoriasView = {
    props: ['token', 'modo'],
    data() {
        const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
        return { desde: hoy.slice(0, 7) + '-01', hasta: hoy, sucursal: '', orden: 'importe', ordenGenerado: 'importe', categorias: [], sucursales: [], cargando: false, generado: false, error: '', periodo: '' };
    },
    computed: { esSubcategoria() { return this.modo === 'subcategorias'; } },
    methods: {
        moneda(valor) { return new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(valor); },
        async generar() {
            if (!this.desde || !this.hasta || this.desde > this.hasta) { this.error = 'Selecciona un rango de fechas válido.'; return; }
            this.cargando = true; this.error = ''; this.generado = false; this.categorias = [];
            try {
                const res = await axios.get(this.esSubcategoria ? '/api/reportes/ventas-subcategorias' : '/api/reportes/ventas-categorias', { headers: { Authorization: 'Bearer ' + this.token }, params: { fecha_inicio: this.desde, fecha_fin: this.hasta, sucursal_id: this.sucursal || undefined, orden: this.orden } });
                this.categorias = this.esSubcategoria ? res.data.subcategorias : res.data.categorias;
                this.ordenGenerado = res.data.orden;
                this.periodo = res.data.fecha_inicio + ' al ' + res.data.fecha_fin;
                this.generado = true;
            } catch (err) { this.error = err.response?.data?.error || 'No se pudo generar el reporte.'; }
            finally { this.cargando = false; }
        }
    },
    async mounted() {
        try { const res = await axios.get('/api/admin/sucursales-publico', { headers: { Authorization: 'Bearer ' + this.token } }); this.sucursales = res.data; }
        catch (err) { this.error = 'No se pudieron cargar las sucursales.'; }
    },
    template: `
        <div class="card">
            <div class="card-header"><h3>Top 10 {{ esSubcategoria ? 'subcategorías' : 'categorías' }}</h3></div>
            <form class="filtros-container reportes-filtros" @submit.prevent="generar">
                <div class="reportes-filtros-grid">
                    <div class="reportes-filtro"><label class="form-label" :for="(modo || 'categorias') + '-desde'">Desde</label><input class="form-control-fecha" :id="(modo || 'categorias') + '-desde'" type="date" v-model="desde" required :disabled="cargando"></div>
                    <div class="reportes-filtro"><label class="form-label" :for="(modo || 'categorias') + '-hasta'">Hasta</label><input class="form-control-fecha" :id="(modo || 'categorias') + '-hasta'" type="date" v-model="hasta" required :disabled="cargando"></div>
                    <div class="reportes-filtro"><label class="form-label" :for="(modo || 'categorias') + '-sucursal'">Sucursal</label><select class="form-select form-control-fecha" :id="(modo || 'categorias') + '-sucursal'" v-model="sucursal" :disabled="cargando"><option value="">Todas las sucursales autorizadas</option><option v-for="s in sucursales" :key="s.id" :value="s.id">{{ s.nombre }}</option></select></div>
                    <div class="reportes-filtro"><label class="form-label" :for="(modo || 'categorias') + '-orden'">Ordenar por</label><select class="form-select form-control-fecha" :id="(modo || 'categorias') + '-orden'" v-model="orden" :disabled="cargando"><option value="importe">Mayor importe vendido</option><option value="cantidad">Mayor cantidad vendida</option></select></div>
                    <div class="reportes-filtros-accion"><button class="btn btn-primary" :disabled="cargando">{{ cargando ? 'Generando…' : 'Generar reporte' }}</button></div>
                </div>
            </form>
            <p class="reportes-descripcion">Unidades vendidas e importe con impuestos, antes de devoluciones. Se usa la {{ esSubcategoria ? 'subcategoría' : 'categoría' }} actual de cada producto y fechas de CDMX.</p>
            <div v-if="error" class="alert alert-danger" role="alert">{{ error }}</div>
            <p v-if="generado">Período: {{ periodo }} · Orden: {{ ordenGenerado === 'cantidad' ? 'Mayor cantidad vendida' : 'Mayor importe vendido' }}</p>
            <div v-if="generado && !categorias.length" class="alert alert-info">No hay ventas en el período seleccionado.</div>
            <div v-if="categorias.length" style="overflow-x: auto;">
                <table><thead><tr><th>Posición</th><th>{{ esSubcategoria ? 'Subcategoría' : 'Categoría' }}</th><th v-if="esSubcategoria">Categoría</th><th>Unidades vendidas</th><th>Total vendido</th></tr></thead>
                    <tbody><tr v-for="(categoria, indice) in categorias" :key="categoria.id"><td>{{ indice + 1 }}</td><td><strong>{{ categoria.nombre }}</strong></td><td v-if="esSubcategoria">{{ categoria.categoria_nombre }}</td><td>{{ categoria.cantidad }}</td><td>{{ moneda(categoria.total) }}</td></tr></tbody>
                </table>
            </div>
        </div>
    `
};

// Un solo punto de acceso; los permisos existentes conservan su alcance.
const CentroReportesView = {
    components: { ReportesView, ReportesVentasView, ReporteCategoriasView, ReporteUtilidadView },
    props: ['apiUrl', 'token', 'userRole'],
    data() { return { seleccion: '' }; },
    computed: {
        tabs() {
            const opciones = [];
            if (this.$root.puede('reportes')) opciones.push(
                { id: 'diario', titulo: 'Diario', descripcion: 'Consulta las ventas de un día por sucursal.', componente: 'ReportesView' },
                { id: 'mensual', titulo: 'Mensual', descripcion: 'Revisa el comportamiento de las ventas durante el mes.', componente: 'ReportesView' }
            );
            if (this.$root.puede('reportes-ventas')) opciones.push(
                { id: 'ventas', titulo: 'Ventas y gráficas', descripcion: 'Compara períodos y sucursales, y descarga el reporte en HTML.', componente: 'ReportesVentasView' },
                { id: 'cierres', titulo: 'Cierres de caja', descripcion: 'Consulta los cierres por período y sucursal.', componente: 'ReportesVentasView' }
            );
            if (this.$root.puede('reportes') || this.$root.puede('reportes-ventas')) opciones.push({ id: 'categorias', titulo: 'Top 10 categorías', descripcion: 'Consulta las categorías líderes por importe o unidades vendidas.', componente: 'ReporteCategoriasView' });
            if (this.$root.puede('reportes') || this.$root.puede('reportes-ventas')) opciones.push({ id: 'subcategorias', titulo: 'Top 10 subcategorías', descripcion: 'Consulta las subcategorías líderes por importe o unidades vendidas.', componente: 'ReporteCategoriasView' });
            if (this.userRole === 'admin') opciones.push({ id: 'utilidad', titulo: 'Utilidad', descripcion: 'Consulta costos y utilidad bruta por producto, categoría y sucursal.', componente: 'ReporteUtilidadView' });
            return opciones;
        },
        activa() { return this.tabs.find(tab => tab.id === this.seleccion) || this.tabs[0]; }
    },
    methods: {
        moverTab(event, indice) {
            const teclas = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
            if (!teclas.includes(event.key)) return;
            event.preventDefault();
            const total = this.tabs.length;
            const siguiente = event.key === 'Home' ? 0 : event.key === 'End' ? total - 1 :
                (indice + (event.key === 'ArrowRight' ? 1 : -1) + total) % total;
            this.seleccion = this.tabs[siguiente].id;
            this.$nextTick(() => this.$el.querySelector('[aria-selected="true"]').focus());
        }
    },
    template: `
        <section class="centro-reportes" v-if="activa">
            <header class="reportes-intro">
                <div class="reportes-icono" aria-hidden="true">▥</div>
                <div><h1>Reportes</h1><p>Consulta y compara los resultados de tus sucursales en un solo lugar.</p></div>
            </header>
            <div class="reportes-tabs" role="tablist" aria-label="Tipos de reporte">
                <button v-for="(tab, indice) in tabs" :key="tab.id" type="button" role="tab"
                    :id="'tab-reporte-' + tab.id" :aria-controls="'panel-reporte-' + tab.id"
                    :aria-selected="activa.id === tab.id" :tabindex="activa.id === tab.id ? 0 : -1"
                    :class="{ activo: activa.id === tab.id }" @click="seleccion = tab.id" @keydown="moverTab($event, indice)">
                    {{ tab.titulo }}
                </button>
            </div>
            <section role="tabpanel" :id="'panel-reporte-' + activa.id" :aria-labelledby="'tab-reporte-' + activa.id">
                <p class="reportes-descripcion">{{ activa.descripcion }}</p>
                <KeepAlive>
                    <component :is="activa.componente" :key="activa.id" :modo="activa.id"
                        :apiUrl="apiUrl" :token="token" :userRole="userRole" />
                </KeepAlive>
            </section>
        </section>
    `
};


const ReclasificarProductosView = {
    props: ['apiUrl', 'token', 'userRole'],
    data() { return { revision: null, historial: [], catalogo: [], ocupado: false, procesando: false,
        detener: false, viva: true, error: '', mensaje: '', filtro: 'cambios', busqueda: '', pagina: 1,
        editor: null, form: { categoriaId: '', subcategoriaId: '', nueva: false, categoria: '', subcategoria: '' } }; },
    computed: {
        resumen() { return this.revision?.resumen || {}; },
        filtradas() {
            const q = this.busqueda.trim().toLocaleLowerCase();
            return (this.revision?.filas || []).filter(f =>
                (this.filtro === 'todos' || (this.filtro === 'cambios' ? !['correcto', 'sin_revisar', 'aplicado'].includes(f.estado) : f.estado === this.filtro)) &&
                (!q || `${f.codigo} ${f.nombre} ${f.nombre_destino || ''} ${f.categoria_actual} ${f.categoria_destino}`.toLocaleLowerCase().includes(q)));
        },
        paginas() { return Math.max(1, Math.ceil(this.filtradas.length / 25)); },
        visibles() { return this.filtradas.slice((this.pagina - 1) * 25, this.pagina * 25); },
        subcategorias() { return this.catalogo.find(c => c.id === this.form.categoriaId)?.subcategorias || []; },
        nuevas() {
            const result = new Map();
            for (const f of this.revision?.filas || []) if (f.estado === 'nueva') {
                const key = `${f.categoria_destino}\u0000${f.subcategoria_destino}`;
                if (!result.has(key)) result.set(key, { categoria: f.categoria_destino, subcategoria: f.subcategoria_destino, cantidad: 0 });
                result.get(key).cantidad++;
            }
            return [...result.values()];
        }
    },
    watch: { filtro() { this.pagina = 1; }, busqueda() { this.pagina = 1; }, paginas(v) { this.pagina = Math.min(this.pagina, v); } },
    methods: {
        headers() { return { Authorization: 'Bearer ' + this.token }; },
        fecha(v) { return v ? new Date(v).toLocaleString('es-MX') : ''; },
        etiqueta(v) { return { sin_revisar: 'Sin revisar', pendiente: 'Pendiente de editar', listo: 'Listo para aplicar', nueva: 'Requiere aprobación', correcto: 'Sin cambio', aplicado: 'Aplicado' }[v] || v; },
        async pedir(ruta, body) {
            const config = { headers: this.headers() };
            const response = body === undefined ? await axios.get('/api/reclasificacion' + ruta, config) :
                await axios.post('/api/reclasificacion' + ruta, body, config);
            return response.data;
        },
        fallo(e) { this.error = e.response?.data?.error || 'No se pudo completar la operación. Tu avance guardado se conserva.'; },
        async iniciar() {
            this.ocupado = true;
            try {
                [this.historial, this.catalogo] = await Promise.all([this.pedir(''), this.pedir('/catalogo')]);
                if (this.historial.length) this.revision = await this.pedir('/' + this.historial[0].id);
            } catch (e) { this.fallo(e); } finally { this.ocupado = false; }
        },
        async cargar(id) {
            if (!id) return;
            this.ocupado = true; this.error = ''; this.mensaje = ''; this.editor = null;
            try { this.revision = await this.pedir('/' + id); this.pagina = 1; }
            catch (e) { this.fallo(e); } finally { this.ocupado = false; }
        },
        async nuevaRevision() {
            this.ocupado = true; this.error = ''; this.mensaje = ''; this.editor = null;
            try {
                this.revision = await this.pedir('', {}); this.historial.unshift(this.revision); this.pagina = 1;
            } catch (e) { this.fallo(e); } finally { this.ocupado = false; }
            if (!this.error) await this.continuar();
        },
        async continuar() {
            this.procesando = true; this.detener = false; this.error = ''; this.mensaje = ''; this.editor = null;
            try {
                while (this.viva && !this.detener && (this.revision?.resumen.sin_revisar || 0) > 0) {
                    this.revision = await this.pedir('/' + this.revision.id + '/procesar', {});
                }
                if (this.viva) this.mensaje = this.detener ? 'Revisión pausada. El avance está guardado.' : 'Revisión terminada. Revisa las propuestas antes de aplicar.';
            } catch (e) { if (this.viva) this.fallo(e); }
            finally { this.procesando = false; }
        },
        editar(f) {
            this.editor = f; this.error = ''; this.mensaje = '';
            const cat = this.catalogo.find(c => c.nombre === f.categoria_destino);
            const sub = cat?.subcategorias.find(s => s.nombre === f.subcategoria_destino);
            this.form = { nombreDestino: f.nombre_destino || f.nombre, categoriaId: cat?.id || '', subcategoriaId: sub?.id || '', nueva: Boolean(f.categoria_destino && !sub),
                categoria: f.categoria_destino || '', subcategoria: f.subcategoria_destino || '' };
            this.$nextTick(() => this.$refs.editor?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
        },
        async modificar(accion, payload) {
            this.ocupado = true; this.error = ''; this.mensaje = '';
            try {
                const antes = this.resumen.aplicado || 0;
                this.revision = await this.pedir('/' + this.revision.id + '/' + accion, { version: this.revision.version, ...payload });
                this.editor = null;
                this.mensaje = accion === 'aplicar' ? `${(this.resumen.aplicado || 0) - antes} cambios aplicados. Los pendientes se conservaron.` : 'Revisión guardada. Aún no se modificaron productos.';
                if (accion === 'aplicar') this.catalogo = await this.pedir('/catalogo');
            } catch (e) { this.fallo(e); } finally { this.ocupado = false; }
        },
        guardarEdicion() {
            if (!this.form.nueva && !this.form.subcategoriaId) { this.error = 'Selecciona categoría y subcategoría.'; return; }
            return this.modificar('editar', { producto_id: this.editor.id, nombre_destino: this.form.nombreDestino, ...(this.form.nueva ?
                { categoria: this.form.categoria, subcategoria: this.form.subcategoria } : { subcategoria_id: this.form.subcategoriaId }) });
        }
    },
    mounted() { this.iniciar(); },
    beforeUnmount() { this.viva = false; this.detener = true; },
    template: `
    <div class="reclasificacion">
        <div class="card">
            <div class="reclasificacion-encabezado">
                <div><h2>Re Clasificar Productos</h2><p>Revisa todo el catálogo, incluidos los productos inactivos.</p></div>
                <button class="btn btn-primary" @click="nuevaRevision" :disabled="ocupado || procesando">{{ revision ? 'Nueva revisión' : 'Iniciar revisión' }}</button>
            </div>
            <p class="reclasificacion-nota">Se corrigen categoría y subcategoría. Si el nombre es solo un modelo de celular y actualmente está en Micas o Fundas, se propone agregar ese prefijo. Los demás nombres, precios e inventario se conservan. Puedes salir y continuar después; las revisiones anteriores quedan guardadas.</p>
            <div class="reclasificacion-filtros" v-if="historial.length">
                <label>Revisión guardada<select :value="revision?.id || ''" @change="cargar($event.target.value)" :disabled="ocupado || procesando">
                    <option v-for="r in historial" :key="r.id" :value="r.id">{{ fecha(r.fecha) }} · {{ r.total }} productos</option>
                </select></label>
                <button class="btn btn-secondary" @click="cargar(revision.id)" :disabled="!revision || ocupado || procesando">Actualizar revisión</button>
            </div>
            <div v-if="error" class="alert alert-danger" role="alert">{{ error }}</div>
            <div v-if="mensaje" class="alert alert-success" role="status">{{ mensaje }}</div>
            <template v-if="revision">
                <div class="reclasificacion-progreso" aria-live="polite">
                    <strong>{{ revision.procesados }} de {{ revision.total }} productos revisados</strong>
                    <progress :value="revision.procesados" :max="revision.total || 1"></progress>
                    <span v-if="procesando">Revisando... Cada lote se guarda automáticamente.</span>
                    <span v-else-if="revision.ocupado">Hay un lote en proceso. Actualiza la revisión en unos momentos.</span>
                </div>
                <div class="reclasificacion-acciones">
                    <button v-if="resumen.sin_revisar && !procesando" class="btn btn-primary" @click="continuar" :disabled="ocupado">Continuar revisión</button>
                    <button v-if="procesando" class="btn btn-secondary" @click="detener = true" :disabled="detener">{{ detener ? 'Pausando al terminar el lote…' : 'Pausar revisión' }}</button>
                    <button class="btn btn-success" @click="modificar('aplicar', {})" :disabled="ocupado || procesando || revision.ocupado || !resumen.listo">Aplicar cambios ({{ resumen.listo || 0 }})</button>
                </div>
                <p class="reclasificacion-nota">Se aplican las propuestas listas, incluidas las ambiguas que ya corregiste. Los pendientes sin editar y los destinos nuevos sin aprobar se omiten.</p>
                <div class="reclasificacion-resumen">
                    <span><b>{{ resumen.listo || 0 }}</b> listos</span><span><b>{{ resumen.pendiente || 0 }}</b> pendientes de editar</span>
                    <span><b>{{ resumen.nueva || 0 }}</b> requieren aprobación</span><span><b>{{ resumen.correcto || 0 }}</b> sin cambio</span><span><b>{{ resumen.aplicado || 0 }}</b> aplicados</span>
                </div>
            </template>
        </div>
        <div class="card" v-if="nuevas.length">
            <h3>Categorías y subcategorías propuestas</h3>
            <p>Aprueba cada destino antes de crearlo. Se creará al aplicar los cambios.</p>
            <div v-for="n in nuevas" :key="n.categoria + '/' + n.subcategoria" class="reclasificacion-destino">
                <div><strong>{{ n.categoria }} → {{ n.subcategoria }}</strong><p>{{ n.cantidad }} productos</p></div>
                <button class="btn btn-primary" :disabled="ocupado || procesando || revision.ocupado" @click="modificar('aprobar', n)">Aprobar destino</button>
            </div>
        </div>
        <form class="card reclasificacion-editor" ref="editor" v-if="editor" @submit.prevent="guardarEdicion">
            <h3>Editar clasificación: {{ editor.nombre }}</h3>
            <p>{{ editor.codigo }} · Actual: {{ editor.categoria_actual }} / {{ editor.subcategoria_actual }}</p>
            <p><strong>Nombre actual:</strong> {{ editor.nombre }}</p>
            <label v-if="editor.nombre_destino && editor.nombre_destino !== editor.nombre">Nombre al aplicar<select v-model="form.nombreDestino"><option :value="editor.nombre_destino">{{ editor.nombre_destino }}</option><option :value="editor.nombre">Conservar: {{ editor.nombre }}</option></select></label>
            <label class="reclasificacion-checkbox"><input type="checkbox" v-model="form.nueva"> Proponer una categoría o subcategoría nueva</label>
            <div class="reclasificacion-filtros" v-if="!form.nueva">
                <label>Categoría<select v-model="form.categoriaId" @change="form.subcategoriaId = ''" required><option value="">Selecciona categoría</option><option v-for="c in catalogo" :value="c.id" :key="c.id">{{ c.nombre }}</option></select></label>
                <label>Subcategoría<select v-model="form.subcategoriaId" required><option value="">Selecciona subcategoría</option><option v-for="s in subcategorias" :value="s.id" :key="s.id">{{ s.nombre }}</option></select></label>
            </div>
            <div class="reclasificacion-filtros" v-else>
                <label>Categoría<input v-model="form.categoria" list="reclasificacion-categorias" maxlength="100" required><datalist id="reclasificacion-categorias"><option v-for="c in catalogo" :key="c.id" :value="c.nombre"></option></datalist></label>
                <label>Subcategoría<input v-model="form.subcategoria" maxlength="100" required></label>
            </div>
            <div class="reclasificacion-acciones"><button class="btn btn-primary" :disabled="ocupado || procesando">Guardar propuesta</button><button type="button" class="btn btn-secondary" @click="editor = null" :disabled="ocupado">Cancelar</button></div>
        </form>
        <div class="card" v-if="revision">
            <div class="reclasificacion-filtros">
                <label>Buscar producto<input v-model="busqueda" placeholder="Nombre o código"></label>
                <label>Mostrar<select v-model="filtro"><option value="cambios">Cambios y pendientes</option><option value="todos">Todos</option><option value="listo">Listos para aplicar</option><option value="pendiente">Pendientes de editar</option><option value="nueva">Requieren aprobación</option><option value="correcto">Sin cambio</option><option value="sin_revisar">Sin revisar</option><option value="aplicado">Aplicados</option></select></label>
            </div>
            <div class="reclasificacion-tabla"><table><thead><tr><th>Nombre actual / código</th><th>Clasificación actual</th><th>Nombre y clasificación propuestos</th><th>Estado / motivo</th><th>Acción</th></tr></thead>
                <tbody><tr v-for="f in visibles" :key="f.id">
                    <td><strong>{{ f.nombre }}</strong><small>{{ f.codigo }}</small></td>
                    <td>{{ f.categoria_actual }}<small>{{ f.subcategoria_actual }}</small></td>
                    <td><strong>{{ f.nombre_destino || f.nombre }}</strong><small v-if="f.nombre_destino && f.nombre_destino !== f.nombre">Se agregará el prefijo al aplicar</small><small>{{ f.categoria_destino || 'Por definir' }} / {{ f.subcategoria_destino }}</small></td>
                    <td><span class="reclasificacion-estado" :class="f.estado">{{ etiqueta(f.estado) }}</span><small>{{ f.motivo }}</small><small v-if="f.editada">Editada manualmente</small><small v-if="f.aprobada">Destino aprobado</small><small v-if="f.aplicado_en">{{ fecha(f.aplicado_en) }}</small></td>
                    <td><button v-if="f.estado !== 'aplicado'" class="btn btn-secondary" @click="editar(f)" :disabled="ocupado || procesando || revision.ocupado">Editar</button><span v-else>Guardado</span></td>
                </tr><tr v-if="!visibles.length"><td colspan="5">No hay productos en este filtro.</td></tr></tbody>
            </table></div>
            <div class="reclasificacion-paginacion"><button class="btn btn-secondary" @click="pagina--" :disabled="pagina <= 1">Anterior</button><span>{{ filtradas.length }} productos · Página {{ pagina }} de {{ paginas }}</span><button class="btn btn-secondary" @click="pagina++" :disabled="pagina >= paginas">Siguiente</button></div>
        </div>
    </div>`
};

const CentroCategoriasView = {
    components: { CategoriasView, SubcategoriasView, ReclasificarProductosView },
    props: ['apiUrl', 'token', 'userRole'],
    data() { return { seleccion: '' }; },
    computed: {
        tabs() {
            return [
                { id: 'categorias', titulo: 'Categorías', componente: 'CategoriasView', descripcion: 'Organiza los grupos principales de tu catálogo.' },
                { id: 'subcategorias', titulo: 'Subcategorías', componente: 'SubcategoriasView', descripcion: 'Organiza las subcategorías dentro de cada categoría.' },
                { id: 'reclasificacion', titulo: 'Re Clasificar Productos', componente: 'ReclasificarProductosView', descripcion: 'Revisa y corrige la clasificación de tus productos.' }
            ].filter(tab => tab.id === 'reclasificacion' ? this.userRole === 'admin' : this.$root.puede(tab.id));
        },
        activa() { return this.tabs.find(tab => tab.id === this.seleccion) || this.tabs[0]; }
    },
    methods: {
        moverTab(event, indice) {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
            event.preventDefault();
            const total = this.tabs.length;
            const siguiente = event.key === 'Home' ? 0 : event.key === 'End' ? total - 1 :
                (indice + (event.key === 'ArrowRight' ? 1 : -1) + total) % total;
            this.seleccion = this.tabs[siguiente].id;
            this.$nextTick(() => this.$el.querySelector('[aria-selected="true"]').focus());
        }
    },
    template: `
        <section v-if="activa">
            <header class="reportes-intro">
                <div><h1>Categorías y subcategorías</h1><p>Organiza tu catálogo en un solo lugar.</p></div>
            </header>
            <div class="reportes-tabs" role="tablist" aria-label="Organización del catálogo">
                <button v-for="(tab, indice) in tabs" :key="tab.id" type="button" role="tab"
                    :id="'tab-catalogo-' + tab.id" :aria-controls="'panel-catalogo-' + tab.id"
                    :aria-selected="activa.id === tab.id" :tabindex="activa.id === tab.id ? 0 : -1"
                    :class="{ activo: activa.id === tab.id }" @click="seleccion = tab.id" @keydown="moverTab($event, indice)">
                    {{ tab.titulo }}
                </button>
            </div>
            <section role="tabpanel" :id="'panel-catalogo-' + activa.id" :aria-labelledby="'tab-catalogo-' + activa.id">
                <p class="reportes-descripcion">{{ activa.descripcion }}</p>
                <component :is="activa.componente" :key="activa.id" :api-url="apiUrl" :token="token" :user-role="userRole" />
            </section>
        </section>
    `
};


const AdministracionView = {
    components: { CaracteristicasView, UsuariosView, SucursalesView, CentroCategoriasView, CostosView },
    props: ['apiUrl', 'token', 'userRole'],
    data() {
        return { seleccion: 'caracteristicas', tabs: [
            { id: 'caracteristicas', titulo: 'Características', componente: 'CaracteristicasView' },
            { id: 'usuarios', titulo: 'Usuarios', componente: 'UsuariosView' },
            { id: 'sucursales', titulo: 'Sucursales', componente: 'SucursalesView' },
            { id: 'categorias', titulo: 'Categorías', componente: 'CentroCategoriasView' },
            { id: 'costos', titulo: 'Costos de compra', componente: 'CostosView' }
        ] };
    },
    computed: { activa() { return this.tabs.find(tab => tab.id === this.seleccion) || this.tabs[0]; } },
    methods: {
        moverTab(event, indice) {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
            event.preventDefault();
            const total = this.tabs.length;
            const siguiente = event.key === 'Home' ? 0 : event.key === 'End' ? total - 1 :
                (indice + (event.key === 'ArrowRight' ? 1 : -1) + total) % total;
            this.seleccion = this.tabs[siguiente].id;
            this.$nextTick(() => this.$el.querySelector('#tab-admin-' + this.seleccion).focus());
        }
    },
    template: `
        <section v-if="userRole === 'admin'">
            <header class="reportes-intro"><div><h1>Administración</h1><p>Configura las funciones del sistema, los accesos y la organización de tu negocio.</p></div></header>
            <div class="reportes-tabs" role="tablist" aria-label="Administración">
                <button v-for="(tab, indice) in tabs" :key="tab.id" type="button" role="tab"
                    :id="'tab-admin-' + tab.id" :aria-controls="'panel-admin-' + tab.id"
                    :aria-selected="seleccion === tab.id" :tabindex="seleccion === tab.id ? 0 : -1"
                    :class="{ activo: seleccion === tab.id }" @click="seleccion = tab.id" @keydown="moverTab($event, indice)">
                    {{ tab.titulo }}
                </button>
            </div>
            <section style="margin-top: 1.5rem;" role="tabpanel" :id="'panel-admin-' + activa.id" :aria-labelledby="'tab-admin-' + activa.id">
                <component :is="activa.componente" :key="activa.id" :api-url="apiUrl" :token="token" :user-role="userRole" />
            </section>
        </section>
    `
};
