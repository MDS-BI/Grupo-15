# Modelo de Datos: Módulo de Operaciones / Manufactura (ERP)

**Rama**: `main` (sin creación de rama ni carpeta nueva) | **Fecha**: 2026-10-21 | **Actualizado**: 2026-11-26
**Fuente base**: `erp_data_model.md` — Módulo 7: Operaciones / Manufactura e integraciones cruzadas.
**Documento relacionado**: [plan.md](plan.md)

> **Nota de reconciliación (trazabilidad).** El archivo fundacional `erp_data_model.md` no está presente en el repositorio al momento de esta redacción. Este documento adopta el esquema canónico de manufactura descrito en la especificación de la funcionalidad (nomenclatura `snake_case`, prefijos de clave `_id`) como **línea base verificable**. Durante la **Fase 1 (Contratos de Datos)** del [plan.md](plan.md) se debe contrastar cada tabla y columna con el `erp_data_model.md` final; cualquier divergencia (nombre, tipo o nulabilidad) se registra como incidencia de arquitectura antes de congelar los contratos de UI.

---

## 1. Alcance del Módulo

El Módulo de Operaciones / Manufactura modela el ciclo **planificado → ejecutado → mantenido** de la producción: qué se debe fabricar (`bill_of_materials`, `routings`), cómo y dónde se fabrica (`work_centers`, `routing_operations`), qué se ordena (planned) y qué se ejecuta (actual) en la planta (`production_orders`, `production_order_operations`, `production_shifts`, `operation_delays`, `delay_reasons`, `material_consumption`, `production_output`), incluyendo la gestión de mantenimiento correctivo y preventivo (`maintenance_tickets`, `preventive_maintenance_orders`).

**Tablas de frontera (integración cruzada, no propias del módulo):**

| Módulo de origen | Tablas de frontera | Rol en manufactura |
|---|---|---|
| Logística / Inventario | `products`, `warehouses` | Bien terminado, componentes y puntos de descuento/ingreso de stock |
| Ventas | `sales_orders` | Disparador de fabricación make-to-order (MTO) |
| Control de Calidad | `quality_inspections` | Ganchos de inspección en proceso y final |
| Núcleo | `companies`, `units_of_measure` | Multi-empresa y unidades de medida |

---

## 2. Clasificación Funcional (Planificado vs. Ejecutado)

| Naturaleza | Tablas | Descripción |
|---|---|---|
| **Maestros de planificación** | `bill_of_materials`, `bom_components`, `work_centers`, `routings`, `routing_operations` | Qué, con qué y dónde *debería* producirse. Definen el estándar/target. |
| **Ejecución transaccional** | `production_orders`, `production_order_operations`, `production_shifts`, `operation_delays`, `material_consumption`, `production_output` | Qué se *ordenó* y qué *ocurrió realmente* en el piso de planta. |
| **Catálogo de apoyo** | `delay_reasons` | Motivos reutilizables para justificar atrasos (predefinidos y personalizados). |
| **Mantenimiento** | `maintenance_tickets`, `preventive_maintenance_orders` | Correctivos escalados desde piso y plan preventivo derivado del historial y desgaste de las máquinas. |
| **Configuración local** | `threshold_settings`, `role_permissions` | Umbrales de alarma y matriz rol×módulo×acción vigente (FR-22), aplicada en UI y store. |

**Pináculo de integración planificado ↔ ejecutado:**

- `bom_components.quantity_per_unit` (consumo teórico por unidad) **vs.** `material_consumption.quantity_consumed` (consumo real por lote).
- `routing_operations.setup_time_minutes` + `run_time_per_unit_minutes` (tiempo estándar) **vs.** `production_order_operations.actual_time_minutes` (tiempo real reportado).

---

## 3. Diccionario de Datos

Convenciones: toda PK es `id` de tipo `uuid`; todos los códigos de negocio (`code`) son `string` únicos por empresa salvo indicación contraria. Los campos `created_at` / `updated_at` son `timestamp` obligatorios y se omiten de la prosa para no repetir. **Nullable** indica si la columna admite `NULL`.

### 3.1 `companies` — Núcleo (frontera)

Rol funcional: raíz de aislamiento multi-empresa (multi-tenant). Toda entidad operativa cuelga de una `company_id`.

| Columna | Tipo | PK/FK | Nullable | Restricciones |
|---|---|---|---|---|
| id | uuid | PK | No | — |
| name | string | — | No | no vacío |
| tax_id | string | — | Sí | único por empresa cuando existe |
| default_currency | string | — | Sí | código ISO 4217 |

### 3.2 `units_of_measure` — Núcleo (frontera)

Rol funcional: normaliza magnitudes físicas (kg, L, unidad, m) usadas en BOM, consumo y salida.

| Columna | Tipo | PK/FK | Nullable | Restricciones |
|---|---|---|---|---|
| id | uuid | PK | No | — |
| code | string | — | No | único (p. ej., `KG`, `UN`) |
| name | string | — | No | no vacío |
| category | string | — | Sí | agrupación (masa, volumen, conteo) |
| company_id | uuid | FK → companies.id | Sí | `NULL` = unidad global del sistema |

### 3.3 `products` — Logística (frontera)

Rol funcional: catálogo maestro de artículos. Distingue con `product_type` el **bien terminado** (se fabrica) del **componente** (se consume).

| Columna | Tipo | PK/FK | Nullable | Restricciones |
|---|---|---|---|---|
| id | uuid | PK | No | — |
| company_id | uuid | FK → companies.id | No | — |
| code | string | — | No | único por empresa |
| name | string | — | No | no vacío |
| product_type | enum | — | No | `finished_good` \| `component` \| `raw_material` |
| uom_id | uuid | FK → units_of_measure.id | No | unidad base de inventario |
| unit_cost | numeric(14,4) | — | Sí | ≥ 0; costo estándar usado en valorización de consumo |

### 3.4 `warehouses` — Logística (frontera)

Rol funcional: puntos físicos de stock. Las bodegas de tipo `production` / WIP son el destino del consumo y la fuente de la salida.

| Columna | Tipo | PK/FK | Nullable | Restricciones |
|---|---|---|---|---|
| id | uuid | PK | No | — |
| company_id | uuid | FK → companies.id | No | — |
| code | string | — | No | único por empresa |
| name | string | — | No | no vacío |
| warehouse_type | enum | — | No | `raw_materials` \| `wip` \| `finished_goods` |

### 3.5 `sales_orders` — Ventas (frontera)

Rol funcional: pedido de venta que dispara fabricación make-to-order (MTO) cuando `make_to_order = true`.

| Columna | Tipo | PK/FK | Nullable | Restricciones |
|---|---|---|---|---|
| id | uuid | PK | No | — |
| company_id | uuid | FK → companies.id | No | — |
| customer_id | uuid | FK → companies.id | Sí | contraparte comercial si se usa esa tabla |
| order_number | string | — | No | único por empresa |
| status | enum | — | No | ciclo de ventas (`open`, `confirmed`, …) |
| make_to_order | boolean | — | No | `default false`; habilita vinculación con producción |
| requested_date | date | — | Sí | fecha requerida por el cliente |

### 3.6 `bill_of_materials` — Manufactura (planificado)

Rol funcional: **cabecera/receta** para fabricar 1 unidad del bien terminado. Define la versión vigente de la estructura.

| Columna | Tipo | PK/FK | Nullable | Restricciones |
|---|---|---|---|---|
| id | uuid | PK | No | — |
| company_id | uuid | FK → companies.id | No | — |
| product_id | uuid | FK → products.id | No | **bien terminado** (`product_type = finished_good`) |
| code | string | — | No | único por empresa |
| version | string | — | No | único por (`product_id`, `version`) |
| effective_from | date | — | No | — |
| effective_to | date | — | Sí | ≥ `effective_from` cuando existe |
| base_quantity | numeric(14,4) | — | No | > 0; rendimiento base (p. ej., 1 unidad o 100 kg) |
| status | enum | — | No | `draft` \| `active` \| `obsolete` |
| notes | string | — | Sí | — |

### 3.7 `bom_components` — Manufactura (planificado)

Rol funcional: **líneas de material** de una BOM. Es la fuente del **consumo teórico**.

| Columna | Tipo | PK/FK | Nullable | Restricciones |
|---|---|---|---|---|
| id | uuid | PK | No | — |
| bom_id | uuid | FK → bill_of_materials.id | No | borrado en cascada con la BOM |
| component_product_id | uuid | FK → products.id | No | **materia prima** (`product_type ∈ {component, raw_material}`) |
| quantity_per_unit | numeric(14,6) | — | No | > 0; consumo teórico por `base_quantity` |
| uom_id | uuid | FK → units_of_measure.id | No | unidad del componente |
| scrap_percentage | numeric(6,3) | — | No | ≥ 0; `default 0`; merma prevista |
| sequence | integer | — | No | ≥ 0; orden de presentación/consumo |
| is_optional | boolean | — | No | `default false`; componentes alternos |

**Restricción clave:** `UNIQUE (bom_id, component_product_id)` para evitar líneas duplicadas.

### 3.8 `work_centers` — Manufactura (planificado, capacidad)

Rol funcional: recurso de capacidad donde se ejecutan las operaciones. Es el eje del cálculo de carga/backlog.

| Columna | Tipo | PK/FK | Nullable | Restricciones |
|---|---|---|---|---|
| id | uuid | PK | No | — |
| company_id | uuid | FK → companies.id | No | — |
| code | string | — | No | único por empresa |
| name | string | — | No | no vacío |
| station_type | enum | — | No | `corte` \| `soldadura` \| `pintura` \| `armado` \| `calidad`; restringe reasignaciones US-11 |
| warehouse_id | uuid | FK → warehouses.id | Sí | bodega WIP por defecto |
| capacity_per_day_minutes | numeric(10,2) | — | No | > 0; capacidad nominal diaria |
| efficiency_factor | numeric(5,4) | — | No | `default 1.0`; rango `(0, 1]` |
| cost_per_hour | numeric(14,4) | — | Sí | ≥ 0 |
| status | enum | — | No | `active` \| `inactive` |
| recommended_maintenance_frequency_days | integer | — | Sí | US-15/AC-68: “Cada cuánto se recomienda mantención”; entero ≥ 1; editable solo por `maintenance` y `plant_manager` |

### 3.9 `routings` — Manufactura (planificado, secuencia)

Rol funcional: **cabecera de ruta** de fabricación para un producto; agrupa las operaciones en secuencia.

| Columna | Tipo | PK/FK | Nullable | Restricciones |
|---|---|---|---|---|
| id | uuid | PK | No | — |
| company_id | uuid | FK → companies.id | No | — |
| product_id | uuid | FK → products.id | No | bien terminado a fabricar |
| code | string | — | No | único por empresa |
| version | string | — | No | único por (`product_id`, `version`) |
| status | enum | — | No | `draft` \| `active` \| `obsolete` |

### 3.10 `routing_operations` — Manufactura (planificado, secuencia)

Rol funcional: **pasos ordenados** de una ruta y sus tiempos estándar. Define la secuencia obligatoria de ejecución.

| Columna | Tipo | PK/FK | Nullable | Restricciones |
|---|---|---|---|---|
| id | uuid | PK | No | — |
| routing_id | uuid | FK → routings.id | No | borrado en cascada con la ruta |
| work_center_id | uuid | FK → work_centers.id | No | recurso donde se ejecuta |
| sequence | integer | — | No | ≥ 10, estrictamente creciente dentro de la ruta |
| description | string | — | Sí | — |
| setup_time_minutes | numeric(10,2) | — | No | ≥ 0; tiempo de alistamiento por lote |
| run_time_per_unit_minutes | numeric(10,4) | — | No | ≥ 0; tiempo de proceso por unidad |

### 3.11 `production_orders` — Manufactura (ejecución)

Rol funcional: **orden de fabricación** de un lote. Es el núcleo operativo y el objeto de la máquina de estados `planned → released → in_progress → completed → cancelled`.

| Columna | Tipo | PK/FK | Nullable | Restricciones |
|---|---|---|---|---|
| id | uuid | PK | No | — |
| company_id | uuid | FK → companies.id | No | — |
| order_number | string | — | No | único por empresa |
| product_id | uuid | FK → products.id | No | bien terminado a producir |
| bom_id | uuid | FK → bill_of_materials.id | No | receta congelada al liberar |
| routing_id | uuid | FK → routings.id | Sí | requerido para generar operaciones |
| **sales_order_id** | uuid | FK → sales_orders.id | **Sí** | **enlace make-to-order opcional** (`NULL` = fabricación a stock) |
| warehouse_id | uuid | FK → warehouses.id | No | bodega destino del bien terminado |
| quantity_planned | numeric(14,4) | — | No | > 0 (variable de trazabilidad) |
| status | enum | — | No | `planned` \| `released` \| `in_progress` \| `completed` \| `cancelled` |
| planned_start_date | date | — | Sí | — |
| planned_end_date | date | — | Sí | ≥ `planned_start_date` |
| actual_start_date | date | — | Sí | se fija al pasar a `in_progress` |
| actual_end_date | date | — | Sí | se fija al pasar a `completed` |
| priority | enum | — | No | `low` \| `normal` \| `high` \| `urgent`; `default normal` |
| is_critical_urgent | boolean | — | No | `default false`; US-13; marca critividad independiente de `priority` |
| scheduled_start_time | string(HH:mm) | — | No | `default '08:00'`; hora por defecto del popup de programación (US-13) |
| scheduled_end_time | string(HH:mm) | — | No | `default '16:00'`; > `scheduled_start_time` |
| notes | string | — | Sí | — |

### 3.12 `production_order_operations` — Manufactura (ejecución)

Rol funcional: **instantánea congelada** de las operaciones de la ruta para una orden concreta; registra estado y tiempo real por paso.

| Columna | Tipo | PK/FK | Nullable | Restricciones |
|---|---|---|---|---|
| id | uuid | PK | No | — |
| production_order_id | uuid | FK → production_orders.id | No | borrado en cascada con la orden |
| routing_operation_id | uuid | FK → routing_operations.id | Sí | origen teórico (puede quedar `NULL` si la ruta cambia después) |
| work_center_id | uuid | FK → work_centers.id | No | copia desnormalizada para reportes |
| sequence | integer | — | No | ≥ 10; orden de ejecución |
| status | enum | — | No | `pending` \| `in_progress` \| `paused` \| `completed` |
| planned_time_minutes | numeric(10,2) | — | No | ≥ 0; estándar congelado |
| actual_time_minutes | numeric(12,2) | — | Sí | ≥ 0; **tiempo efectivo** (sin atrasos) para trazabilidad de desempeño real |
| delay_time_minutes | numeric(12,2) | — | No | `default 0`; ≥ 0; suma de atrasos justificados de la operación (derivada y persistida al cerrar) |
| quantity_completed | numeric(14,4) | — | No | `default 0`; ≥ 0; ≤ `production_orders.quantity_planned`; **acumulado por operación a través de todos los turnos, no se reinicia** |
| scrap_quantity | numeric(14,4) | — | No | `default 0`; ≥ 0 |
| operator_id | uuid | FK → (usuarios/operadores) | Sí | **sensible**: métricas por persona; ver §7 |
| started_at | timestamp | — | Sí | se fija al primer `Iniciar`; se conserva entre pausas/reinicios |
| completed_at | timestamp | — | Sí | ≥ `started_at` cuando existe; se fija una sola vez (sin doble cierre) |

> **Regla de tiempo efectivo (US-06):** `actual_time_minutes = (completed_at − started_at) − Σ operation_delays.duration_minutes`. Los atrasos con `ended_at = NULL` al finalizar la operación **no** se descuentan hasta ser corregidos; al corregirlos se recalcula `actual_time_minutes` y `delay_time_minutes`. La UI muestra los segundos con tolerancia máxima de 1 s.

### 3.13 `material_consumption` — Manufactura (ejecución)

Rol funcional: **registro real de consumo** en el piso de planta. Conecta el componente teórico del BOM con el movimiento de inventario real.

| Columna | Tipo | PK/FK | Nullable | Restricciones |
|---|---|---|---|---|
| id | uuid | PK | No | — |
| production_order_id | uuid | FK → production_orders.id | No | — |
| po_operation_id | uuid | FK → production_order_operations.id | Sí | operación que origina el consumo |
| component_product_id | uuid | FK → products.id | No | materia prima consumida |
| bom_component_id | uuid | FK → bom_components.id | Sí | línea teórica de referencia (puede ser consumo no planeado) |
| warehouse_id | uuid | FK → warehouses.id | No | bodega fuente (descuento de stock) |
| quantity_consumed | numeric(14,6) | — | No | > 0; **variable de trazabilidad** de consumo real |
| uom_id | uuid | FK → units_of_measure.id | No | — |
| lot_number | string | — | Sí | trazabilidad de lote |
| consumed_at | timestamp | — | No | — |
| consumed_by | uuid | FK → (usuarios/operadores) | Sí | **sensible**: quién registró; ver §6 |

### 3.14 `production_output` — Manufactura (ejecución)

Rol funcional: **registro real de bien terminado** producido (ingreso a bodega), incluyendo merma.

| Columna | Tipo | PK/FK | Nullable | Restricciones |
|---|---|---|---|---|
| id | uuid | PK | No | — |
| production_order_id | uuid | FK → production_orders.id | No | — |
| product_id | uuid | FK → products.id | No | bien terminado producido |
| warehouse_id | uuid | FK → warehouses.id | No | bodega destino (ingreso de stock) |
| quantity_produced | numeric(14,4) | — | No | > 0; **variable de trazabilidad** de salida real |
| scrap_quantity | numeric(14,4) | — | No | `default 0`; ≥ 0 |
| lot_number | string | — | Sí | trazabilidad de lote terminado |
| uom_id | uuid | FK → units_of_measure.id | No | — |
| produced_at | timestamp | — | No | — |
| recorded_by | uuid | FK → (usuarios/operadores) | Sí | **sensible**: quién reportó; ver §6 |

### 3.15 `quality_inspections` — Control de Calidad (frontera, gancho)

Rol funcional: inspección asociada (en proceso o final) desde el módulo de calidad. Manufactura solo la **referencia**; no la posee.

| Columna | Tipo | PK/FK | Nullable | Restricciones |
|---|---|---|---|---|
| id | uuid | PK | No | — |
| company_id | uuid | FK → companies.id | No | — |
| inspection_type | enum | — | No | `in_process` \| `final` |
| production_order_id | uuid | FK → production_orders.id | Sí | gancho hacia la orden |
| po_operation_id | uuid | FK → production_order_operations.id | Sí | inspección en proceso por paso |
| product_id | uuid | FK → products.id | Sí | inspección final sobre el bien terminado |
| status | enum | — | No | `pending` \| `passed` \| `failed` |

> **Decisión de frontera:** la orden de producción **no** almacena un `quality_status` propio; el estado de calidad se **deriva** consultando `quality_inspections`. Esto evita acoplar el ciclo de manufactura al ciclo de calidad y mantiene la integración como hook de solo lectura hasta la Fase 4.

### 3.16 `production_shifts` — Manufactura (ejecución, US-06)

Rol funcional: **turno de trabajo del operador** sobre una operación concreta. Es la unidad que reinicia el contador de piezas y agrupa los atrasos justificados del turno.

| Columna | Tipo | PK/FK | Nullable | Restricciones |
|---|---|---|---|---|
| id | uuid | PK | No | — |
| po_operation_id | uuid | FK → production_order_operations.id | No | borrado en cascada con la operación |
| operator_id | uuid | FK → (usuarios/operadores) | Sí | **sensible**: contexto operacional, no evaluación; ver §7 |
| shift_number | integer | — | No | ≥ 1; consecutivo dentro de `po_operation_id`; `UNIQUE (po_operation_id, shift_number)` |
| status | enum | — | No | `in_progress` \| `completed` |
| started_at | timestamp | — | No | inicio del turno |
| ended_at | timestamp | — | Sí | ≥ `started_at`; se fija al finalizar el turno/operación |
| quantity_counted | numeric(14,4) | — | No | `default 0`; ≥ 0; **contador del turno, se reinicia en cada turno nuevo** |
| supervisor_validated | boolean | — | No | `default false`; cierre aprobado por supervisor |
| validated_by | uuid | FK → (usuarios/supervisores) | Sí | obligatorio cuando `supervisor_validated = true` |
| validated_at | timestamp | — | Sí | obligatorio cuando `supervisor_validated = true` |
| supervisor_notes | string | — | Sí | nota opcional de supervisión |

**Reglas**
- Un operador solo puede tener un turno `in_progress` a la vez; una operación solo puede tener un turno `in_progress` a la vez.
- Al iniciar un turno nuevo, `quantity_counted` arranca en `0`; el acumulado de la operación (`production_order_operations.quantity_completed`) se conserva.
- Finalizar la operación cierra el turno activo (`status = completed`, `ended_at = completed_at`).
- Incrementar/decrementar/fijar el contador del turno ajusta también `production_order_operations.quantity_completed` en el mismo delta; nunca se permiten valores negativos.
- `supervisor_validated = true` exige `status = completed`, `validated_by`, `validated_at` y ningún `operation_delay` abierto; la aprobación no elimina ni reescribe atrasos.

### 3.17 `delay_reasons` — Manufactura (catálogo de apoyo, US-06)

Rol funcional: **catálogo de motivos** para justificar atrasos. Los predefinidos son globales de la empresa; los personalizados se crean desde el turno y quedan reutilizables durante ese turno.

| Columna | Tipo | PK/FK | Nullable | Restricciones |
|---|---|---|---|---|
| id | uuid | PK | No | — |
| company_id | uuid | FK → companies.id | No | — |
| label | string | — | No | no vacío; `UNIQUE (company_id, lower(label))` |
| origin | enum | — | No | `predefined` \| `custom` |
| scope | enum | — | No | `global` \| `shift`; `predefined` ⇒ `global`; `custom` ⇒ `shift` |
| production_shift_id | uuid | FK → production_shifts.id | Sí | obligatorio cuando `scope = shift`; `NULL` cuando `scope = global` |
| active | boolean | — | No | `default true`; un motivo inactivo no se ofrece en el selector |
| created_by | uuid | FK → (usuarios/operadores) | Sí | autor del motivo personalizado; **sensible** |

**Reglas**
- No se puede iniciar un atraso sin `delay_reason_id` activo.
- Un motivo `custom` solo es visible para turnos de la misma empresa/operador mientras el turno esté vigente; los predefinidos están siempre disponibles.
- Etiquetas duplicadas (sin distinguir mayúsculas) se rechazan con un mensaje bloqueante.

### 3.18 `operation_delays` — Manufactura (ejecución, US-06)

Rol funcional: **atraso justificado** de una operación. Mientras está abierto pausa el tiempo efectivo; puede quedar abierto al cerrar la operación y corregirse después sin borrar el registro.

| Columna | Tipo | PK/FK | Nullable | Restricciones |
|---|---|---|---|---|
| id | uuid | PK | No | — |
| po_operation_id | uuid | FK → production_order_operations.id | No | borrado en cascada con la operación |
| production_shift_id | uuid | FK → production_shifts.id | No | turno en el que ocurrió el atraso |
| delay_reason_id | uuid | FK → delay_reasons.id | No | motivo obligatorio |
| started_at | timestamp | — | No | ≥ turno.`started_at` |
| ended_at | timestamp | — | Sí | `NULL` = atraso abierto; ≥ `started_at` cuando existe |
| duration_minutes | numeric(12,2) | — | Sí | ≥ 0; calculada al cerrar/corregir; `NULL` mientras está abierto |
| status | enum | — | No | `open` \| `closed`; consistente con `ended_at` |
| note | string | — | Sí | detalle libre del operador |
| corrected_at | timestamp | — | Sí | marca de corrección posterior al cierre de la operación |
| corrected_by | uuid | FK → (usuarios/operadores) | Sí | autor de la corrección; **sensible** |
| correction_note | string | — | Sí | justificación de la corrección |

**Reglas**
- Un solo atraso `open` por `po_operation_id` (restricción única parcial); iniciar otro exige cerrar el actual.
- `ended_at` y `duration_minutes` se calculan al cerrar; `duration_minutes = (ended_at − started_at)` en minutos decimales.
- Al finalizar la operación con un atraso abierto, el atraso **permanece abierto** (`status = open`) y se marca en la UI como *pendiente de corrección*; no bloquea el cierre.
- Corregir un atraso abierto fija `ended_at`/`duration_minutes`, actualiza `corrected_at`/`corrected_by`/`correction_note`, y recalcula `delay_time_minutes` y `actual_time_minutes` de la operación.
- Los atrasos son append-only: nunca se eliminan; una corrección deja rastro de auditoría.

### 3.19 `maintenance_tickets` — Manufactura (mantenimiento correctivo, US-09)

Rol funcional: **ticket correctivo** originado por un incidente escalado desde piso (US-07) o registrado manualmente por el Encargado de Mantenimiento. Traza la avería, la intervención y el tiempo real de parada que alimenta el OEE.

| Columna | Tipo | PK/FK | Nullable | Restricciones |
|---|---|---|---|---|
| id | uuid | PK | No | — |
| company_id | uuid | FK → companies.id | No | — |
| ticket_code | string | — | No | único por empresa |
| work_center_id | uuid | FK → work_centers.id | No | máquina/línea afectada |
| po_operation_id | uuid | FK → production_order_operations.id | Sí | operación activa al momento del fallo |
| operation_delay_id | uuid | FK → operation_delays.id | Sí | evento de parada que originó el ticket; **único cuando existe** (escalamiento idempotente) |
| reported_by | uuid | FK → (usuarios/operadores) | Sí | **sensible**: quién reportó; ver §7 |
| description | string | — | No | no vacío; síntoma reportado |
| priority | enum | — | No | `urgent` \| `high` \| `normal`; el escalamiento de US-07 crea `urgent` |
| scheduled_start_date | date | — | Sí | US-15; requerido para aparecer en el calendario y en “Activos” |
| scheduled_end_date | date | — | Sí | US-15; ≥ `scheduled_start_date`; si vence sin resolución, la vista eleva la fecha visible a hoy sin persistirla |
| ticket_status | enum | — | No | `open` \| `in_progress` \| `resolved` |
| escalated_to_maint | boolean | — | No | `default true`; indica que proviene del escalamiento de US-07 |
| technician_ext_hr_employee_id | string | — | Sí | puente de solo lectura a Recursos Humanos; obligatorio en `in_progress` y `resolved` |
| intervention_started_at | timestamp | — | Sí | obligatorio en `in_progress` y `resolved` |
| resolved_at | timestamp | — | Sí | obligatorio en `resolved`; ≥ `intervention_started_at` |
| downtime_started_at | timestamp | — | Sí | inicio real de la parada técnica |
| downtime_ended_at | timestamp | — | Sí | fin real de la parada técnica; ≥ `downtime_started_at` |
| downtime_minutes | numeric(12,2) | — | Sí | ≥ 0; derivado de las marcas de tiempo; alimenta OEE |
| cause_reason_id | uuid | FK → delay_reasons.id | Sí | causa clasificada del incidente |
| resolution_notes | string | — | Sí | detalle del cierre de la intervención |

**Reglas**
- Un `operation_delay_id` genera como máximo un ticket cuando no es `NULL` (idempotencia del escalamiento).
- `ticket_status = open` ⇒ `technician_ext_hr_employee_id`, `intervention_started_at` y `resolved_at` son `NULL`.
- `ticket_status = in_progress` ⇒ técnico e `intervention_started_at` no nulos; `resolved_at` nulo. Como máximo un ticket `in_progress` por `work_center_id`.
- `ticket_status = resolved` ⇒ `resolved_at`, `downtime_started_at`, `downtime_ended_at` y `downtime_minutes` no nulos; `downtime_ended_at ≥ downtime_started_at`.
- Un ticket resuelto **no se reabre**: una nueva incidencia crea un ticket nuevo vinculado al mismo evento o a uno nuevo.
- Los tickets son append-only salvo la excepción controlada de US-15: un ticket resuelto puede eliminarse desde “Históricos” con `ConfirmDialog.js` y rol `maintenance`; nunca se reabre ni se edita.
- `scheduled_start_date` y `scheduled_end_date` se asignan desde “Programar mantención”: el ticket pasa a `in_progress` y el `work_center` a `fault`; aparece de inmediato en calendario y en “Activos” (AC-69).
- Solo `maintenance` programa, reprograma, resuelve y elimina mantenciones; `plant_manager` además edita “Cada cuánto se recomienda mantención” en la pestaña Máquinas (AC-68).

### 3.20 `preventive_maintenance_orders` — Manufactura (mantenimiento preventivo, US-09)

Rol funcional: **orden de mantenimiento preventivo** programada a partir del historial de fallos y del indicador derivado de desgaste de una máquina. No reemplaza ni reabre tickets correctivos.

| Columna | Tipo | PK/FK | Nullable | Restricciones |
|---|---|---|---|---|
| id | uuid | PK | No | — |
| company_id | uuid | FK → companies.id | No | — |
| order_code | string | — | No | único por empresa |
| work_center_id | uuid | FK → work_centers.id | No | máquina objetivo |
| source_ticket_id | uuid | FK → maintenance_tickets.id | Sí | ticket de desgaste que sustenta la orden |
| title | string | — | No | no vacío; descripción breve de la preventiva |
| planned_date | date | — | No | fecha objetivo de ejecución (legado US-09) |
| scheduled_start_date | date | — | Sí | US-15; requerido para el calendario; si falta, se deriva de `planned_date` al hidratar |
| scheduled_end_date | date | — | Sí | US-15; ≥ `scheduled_start_date`; si falta, se deriva de `planned_date` al hidratar |
| status | enum | — | No | `planned` \| `in_progress` \| `completed` \| `cancelled` |
| technician_ext_hr_employee_id | string | — | Sí | puente de solo lectura a Recursos Humanos |
| completed_at | timestamp | — | Sí | obligatorio en `completed` |
| downtime_minutes | numeric(12,2) | — | Sí | ≥ 0; parada técnica real de la preventiva |
| notes | string | — | Sí | observaciones del planificador/técnico |

**Reglas**
- Transiciones permitidas: `planned → in_progress → completed`; `cancelled` alcanzable solo desde `planned` o `in_progress`.
- `status = completed` ⇒ `completed_at` no nulo.
- Una orden preventiva no reabre ni reemplaza el `source_ticket_id`; este se conserva como trazabilidad.
- El **indicador de desgaste** que justifica la orden es derivado (frecuencia de fallos, paradas acumuladas por período) y **no se persiste**.
- Las órdenes preventivas son append-only en su historial: los cambios de estado se registran con marcas de tiempo.

### 3.21 `threshold_settings` — Manufactura (configuración local, US-08)

Rol funcional: **umbral crítico** por indicador de planta. Alimenta las alarmas del panel de desempeño y se persiste en el snapshot `erp.manufacturing.v2`.

| Columna | Tipo | PK/FK | Nullable | Restricciones |
|---|---|---|---|---|
| id | uuid | PK | No | — |
| company_id | uuid | FK → companies.id | No | — |
| indicator | enum | — | No | `load` \| `oee` \| `downtime` \| `fulfillment`; único por empresa |
| threshold | numeric(10,4) | — | No | rango según indicador (fracción 0–1 o minutos ≥ 0) |
| comparison | enum | — | No | `lt` \| `gt`; `default lt` salvo `downtime` que usa `gt` |
| updated_at | timestamp | — | No | marca de la última configuración |

**Reglas**
- Un solo umbral activo por `company_id` + `indicator`.
- `indicator = oee | load | fulfillment` ⇒ `threshold` en `[0, 1]`.
- `indicator = downtime` ⇒ `threshold ≥ 0` en minutos y `comparison = gt`.
- Los umbrales son configuración, no métricas de desempeño de personas.

### 3.22 `role_permissions` — Manufactura (configuración local, US-08)

Rol funcional: **matriz rol×módulo×acción** definida en FR-22. La UI oculta las celdas `—` y el store las rechaza antes de persistir; el conjunto de roles se resuelve en el login y el rol activo se elige entre los asignados.

| Columna | Tipo | PK/FK | Nullable | Restricciones |
|---|---|---|---|---|
| id | uuid | PK | No | — |
| company_id | uuid | FK → companies.id | No | — |
| role | enum | — | No | `plant_manager` \| `planner` \| `production_engineer` \| `supervisor` \| `operator` \| `maintenance` |
| module | enum | — | No | `dashboard` \| `bom` \| `orders` \| `operator` \| `supervision` \| `scheduling` \| `line_balance` \| `maintenance` \| `roles` |
| action | enum | — | No | `view` \| `create` \| `edit` \| `approve_close` \| `export` \| `configure_thresholds` |
| allowed | boolean | — | No | `default false`; `true` equivale a `Sí` en FR-22 |
| updated_at | timestamp | — | No | marca de la última configuración |

**Reglas**
- `(company_id, role, module, action)` es único; la matriz completa se reproduce en la sección FR-22 de `spec.md`.
- `plant_manager` permite todas las acciones; solo `plant_manager` y `planner` pueden `create`/`edit`/`approve_close` en `orders`; solo `plant_manager` y `maintenance` pueden `approve_close` en `maintenance`; `operator` solo `view`/`create` en `operator` y `view`/`create` de incidentes en `maintenance`; `production_engineer` puede `create`/`edit` en `bom` y `line_balance`.
- `configure_thresholds` solo es `true` para `plant_manager` en `dashboard`; `roles` solo es accesible para `plant_manager`.
- La matriz no depende de controles de rol dentro de paneles ni tarjetas: el cambio entre roles asignados ocurre solo en el menú de usuario superior; "Ver como" solo previsualiza y no amplía permisos. Cada mutación se valida contra el rol activo y, si hay previsualización, contra la intersección con el rol previsualizado.

### 3.23 `role_users_plant_manager` — Identidades demo (US-12)

Rol funcional: **cuenta demo del rol Jefa de Planta (`plant_manager`, administrador)**. No existe la cuenta genérica `usuario`.

| Columna | Tipo | PK/FK | Nullable | Restricciones |
|---|---|---|---|---|
| id | uuid | PK | No | — |
| company_id | uuid | FK → companies.id | No | — |
| username | string | — | No | minúsculas, único en esta tabla; demo: `jefa` |
| password | string | — | No | demo: `jefa`; actualizable con `changeUserPassword` |
| display_name | string | — | Sí | demo: `Bárbara Ilicura Sotomayor` |
| module_home | string | — | Sí | demo: `plant` (`#/plant`) |
| created_at | timestamp | — | No | — |

### 3.24 `role_users_supervisor` — Identidades demo (US-12)

Rol funcional: **cuenta demo del rol Supervisor de Línea (`supervisor`)**.

| Columna | Tipo | PK/FK | Nullable | Restricciones |
|---|---|---|---|---|
| id | uuid | PK | No | — |
| company_id | uuid | FK → companies.id | No | — |
| username | string | — | No | minúsculas, único en esta tabla; demo: `supervisor` |
| password | string | — | No | demo: `supervisor`; actualizable con `changeUserPassword` |
| display_name | string | — | Sí | demo: `Cristóbal Zermeño Aravena` |
| module_home | string | — | Sí | demo: `supervision` (`#/supervision`) |
| created_at | timestamp | — | No | — |

### 3.25 `role_users_planner` — Identidades demo (US-12)

Rol funcional: **cuenta demo del rol Planificador (`planner`)**.

| Columna | Tipo | PK/FK | Nullable | Restricciones |
|---|---|---|---|---|
| id | uuid | PK | No | — |
| company_id | uuid | FK → companies.id | No | — |
| username | string | — | No | minúsculas, único en esta tabla; demo: `planificador` |
| password | string | — | No | demo: `planificador`; actualizable con `changeUserPassword` |
| display_name | string | — | Sí | demo: `Marisol Antihuala Cárcamo` |
| module_home | string | — | Sí | demo: `scheduling` (`#/scheduling`) |
| created_at | timestamp | — | No | — |

### 3.26 `role_users_operator` — Identidades demo (US-12)

Rol funcional: **cuenta demo del rol Operador (`operator`)**. Etiqueta visible canónica: `Operador`.

| Columna | Tipo | PK/FK | Nullable | Restricciones |
|---|---|---|---|---|
| id | uuid | PK | No | — |
| company_id | uuid | FK → companies.id | No | — |
| username | string | — | No | minúsculas, único en esta tabla; demo: `operador` |
| password | string | — | No | demo: `operador`; actualizable con `changeUserPassword` |
| display_name | string | — | Sí | demo: `Yanis Cheuquemán Linco` |
| module_home | string | — | Sí | demo: `operator` (`#/operator`) |
| created_at | timestamp | — | No | — |

### 3.27 `role_users_maintenance` — Identidades demo (US-12)

Rol funcional: **cuenta demo del rol Encargado de Mantenimiento (`maintenance`)**.

| Columna | Tipo | PK/FK | Nullable | Restricciones |
|---|---|---|---|---|
| id | uuid | PK | No | — |
| company_id | uuid | FK → companies.id | No | — |
| username | string | — | No | minúsculas, único en esta tabla; demo: `mantencion` |
| password | string | — | No | demo: `mantencion`; actualizable con `changeUserPassword` |
| display_name | string | — | Sí | demo: `Ruperto Espinoza Gaete`; visible solo para `maintenance` y `plant_manager` |
| module_home | string | — | Sí | demo: `maintenance` (`#/maintenance`) |
| created_at | timestamp | — | No | — |

### 3.28 `role_users_production_engineer` — Identidades demo (US-12)

Rol funcional: **cuenta demo del rol Ingeniero de Producción (`production_engineer`)**.

| Columna | Tipo | PK/FK | Nullable | Restricciones |
|---|---|---|---|---|
| id | uuid | PK | No | — |
| company_id | uuid | FK → companies.id | No | — |
| username | string | — | No | minúsculas, único en esta tabla; demo: `ingeniero` |
| password | string | — | No | demo: `ingeniero`; actualizable con `changeUserPassword` |
| display_name | string | — | Sí | demo: `Efraín Troncoso Bustamante` |
| module_home | string | — | Sí | demo: `line-balance` (`#/line-balance`) |
| created_at | timestamp | — | No | — |

**Reglas de las seis tablas de roles (AC-47 a AC-52, AC-82 a AC-90, AC-117 a AC-118, AC-127 a AC-132)**
- Cada cuenta demo arranca en una sola tabla; la Jefa puede inscribirla en otras y las cuentas `usuario`, `test` y `doble` no existen. Las seis credenciales iniciales tienen usuario y contraseña idénticos:
  - `jefa` / `jefa` / `Bárbara Ilicura Sotomayor` / `#/plant`
  - `planificador` / `planificador` / `Marisol Antihuala Cárcamo` / `#/scheduling`
  - `ingeniero` / `ingeniero` / `Efraín Troncoso Bustamante` / `#/line-balance`
  - `supervisor` / `supervisor` / `Cristóbal Zermeño Aravena` / `#/supervision`
  - `operador` / `operador` / `Yanis Cheuquemán Linco` / `#/operator`
  - `mantencion` / `mantencion` / `Ruperto Espinoza Gaete` / `#/maintenance`
- `rolesForUsername(roleUsers, username)` normaliza el usuario a minúsculas y usa `CANONICAL_ROLES.filter(...)` para recolectar **todos** los roles de las seis tablas en orden canónico, con un máximo de una fila por tabla y `[]` para entradas vacías o inexistentes.
- `authenticate` valida la contraseña vigente (inicial o cambiada) en cualquiera de las tablas y devuelve todos los roles resolutos; el login activa el primero asignado o el rol persistido en `erp.manufacturing.role` si pertenece a esa lista.
- `addRoleUser(role, { username })` crea, si falta, una fila en una sola tabla con `password = username`, `company_id = 'cmp_1'`, `id` prefijado `ru` y `created_at` ISO; deduplica por `username` dentro de esa tabla y persiste en `erp.manufacturing.v2`.
- `assignRoleToUser(username, role)` agrega una fila a la tabla indicada para una cuenta existente, usa la credencial ya vigente, rechaza roles duplicados y persiste en `erp.manufacturing.v2`; el formulario "Asignar rol adicional" confirma con `showToast`.
- `createUserWithRoles(username, roles)` (alta multi-rol, AC-117/AC-118) normaliza el usuario a minúsculas, conserva como máximo los seis roles canónicos únicos e ignora duplicados o valores inválidos, crea una fila por cada tabla seleccionada con contraseña inicial igual al `username`, persiste una sola vez y emite `change`; el formulario vuelve a una sola fila de rol tras el toast de confirmación.
- `removeRoleUser(role, username)` (baja confirmada, AC-88) normaliza el usuario, elimina únicamente la fila de la tabla indicada, persiste y emite `change`. Devuelve `{ ok: true, role, username, removed }` o `{ ok: false, reason }` con `invalid-input`, `user-not-found` o `last-plant-manager`; este último motivo impide dejar `role_users_plant_manager` vacía y no muta ninguna tabla. Cancelar o cerrar `ConfirmDialog.js` tampoco muta el snapshot.
- `changeUserPassword(username, currentPassword, newPassword)` (AC-90) normaliza el usuario, exige contraseña actual válida y nueva no vacía (después de recortar espacios), actualiza `password` en **todas** las tablas donde aparezca el usuario, persiste y emite un solo `change`. Ante usuario inexistente, contraseña actual inválida o nueva vacía devuelve `{ ok: false, reason }` con `user-not-found`, `invalid-current-password` o `empty-password` sin mutar datos. El cambio es válido para cualquier rol activo y se conserva tras logout y recarga.
- Con dos o más roles asignados, el único control de cambio está en el menú de usuario superior, junto a "Cerrar sesión"; no hay controles de cambio en paneles, módulos ni tarjetas. El módulo activo se resuelve con `MODULE_ACCESS[activeRole]`; solo `plant_manager` puede iniciar "Ver como" desde ese menú como previsualización temporal sin persistir el rol activo ni ampliar permisos.
- `MODULE_ACCESS` (AC-51): `production_engineer` accede a `dashboard`, `bom`, `line-balance` y `plant` solo lectura; supervisor pierde `orders`; operator queda exactamente `['operator', 'scheduling']` y en scheduling solo ve el Calendario Mensual sin pestaña “Listado”; maintenance queda exactamente `['maintenance', 'scheduling']` y su “Listado” muestra “Mantenimientos activos”; `roles` solo para `plant_manager`.
- Los nombres de `hr_employees` son visibles solo para `supervisor` y `plant_manager`; los demás roles ven iniciales o “[Rol]”. Los nombres de técnicos son visibles solo para `maintenance` y `plant_manager`; los demás ven máquina + duración.
- Las tablas se restauran con `resetDemoData()` y se persisten en `erp.manufacturing.v2`; la restauración reconstruye las credenciales iniciales y el dataset completo de la sección **Datos de demostración** de `spec.md` con fechas relativas.

### 3.29 `order_stations` — Dotación por orden (US-14)

Rol funcional: **pre carga de estaciones/máquinas derivada de BOM/ruta** y dotación editable desde supervisión. Una estación equivale a un `work_center` existente, sin subdivisiones.

| Columna | Tipo | PK/FK | Nullable | Restricciones |
|---|---|---|---|---|
| id | uuid | PK | No | — |
| company_id | uuid | FK → companies.id | No | — |
| production_order_id | uuid | FK → production_orders.id | No | borrado en cascada con la orden |
| work_center_id | uuid | FK → work_centers.id | No | estación = máquina |
| sequence | integer | — | No | ≥ 10; entregado por `deriveBomStations` |
| operator_ext_hr_employee_ids | string[] | — | No | `default []`; operadores asignados a la estación en esta orden |
| source | enum | — | No | `bom_derived` \| `manual`; la edición manual cambia el valor a `manual` |
| created_at | timestamp | — | No | — |
| updated_at | timestamp | — | No | — |

**Reglas**
- `(production_order_id, work_center_id, sequence)` es único; `ensureBomStationsForOrder` es idempotente y no duplica filas al liberar la orden.
- `deriveBomStations` es puro: lee la receta/ruta del BOM (`routing_operations` + `work_centers`) y calcula `planned_time_minutes` con `plannedTimeMinutes` de `src/domain/operation-planning.js`, conservando la integración con `capacity.js`.
- Añadir o quitar estaciones y operadores persiste en `erp.manufacturing.v2` y emite `change`; no altera `production_order_operations` ni `shift_assignments`.
- El detalle diario muestra `Secuencia <N>` con título explicativo y cantidad de trabajadores, sin doble numeración `1., 2., 3.` en la misma fila (AC-64).
- “Editar estaciones y trabajadores” (solo supervisor y plant_manager) redirige a `#/supervision` y abre esa orden en `SupervisorLinePanel.js`; `#/orders` conserva buscador y filtro de prioridad sin controles de dotación (AC-65/AC-66).

### 3.30 Conjuntos de datos de demostración

`createFixtureSnapshot()` y `resetDemoData()` construyen el dataset semilla y, bajo demanda, el dataset de volumen. Todas las fechas se derivan de `demo-dates.js` y se recalculan al reiniciar.

| Conjunto | Reglas de contenido |
|---|---|
| Semilla | 1 empresa, 3 bodegas, 4 UoM y 13 productos: 4 terminados (`Bicicleta Urbana 700c`, `Bicicleta Cargo 700c`, `Cuadro Soldado`, `Rueda Armada`), 6 componentes/subensambles y 3 materias primas. |
| BOM | 4 BOM vigentes, uno por producto terminado, con profundidad máxima 4 y sin ciclos; cada orden liberada/en curso congela su versión. |
| Centros | 10 `work_centers`, uno (`Horno de Curado`) con `active = false`; estados `available`, `in_operation` y `fault` presentes en el arranque. El centro inactivo no admite programación nueva. |
| Órdenes | 40 filas: 12 `planned` (4 sin fechas), 6 `released`, 6 `in_progress`, 14 `completed` y 2 `cancelled`, distribuidas 10/20/10 entre mes anterior/actual/siguiente. |
| Turnos y atrasos | 5 turnos `completed` sin validar, 2 validados, 3 atrasos `open` (uno escalado) y 8 `closed` con marca de corrección. |
| Tickets | 15 correctivos: 5 `open`, 5 `in_progress`, 5 `resolved`; 5 `urgent`, 5 `high`, 5 `normal`; al menos 2 activos programados entre hoy y `relativeDay(+10)`. |
| Preventivas | 5: 1 vencida sin resolver, 2 vigentes entre `relativeDay(+2)` y `relativeDay(+8)`, 1 `in_progress` y 1 `completed`. |
| RR.HH. | 12 empleados con nombres ficticios únicos: 6 operadores, 3 técnicos, 1 supervisora, 1 planificador y 1 jefa de planta. |
| Cuentas | 6 filas, una por tabla de rol, con credenciales literales de la sección anterior. |
| `demo-volume-500` | 500 órdenes deterministas (125 completed, 100 in_progress, 100 released, 125 planned, 50 cancelled) con BOM de 4 niveles; no se instala en el arranque ni en `resetDemoData()`, se genera explícitamente para SC-07. |

---

## 4. Relaciones y Cardinalidades

| Relación | Cardinalidad | Semántica |
|---|---|---|
| companies → (todas) | 1:N | aislamiento multi-empresa |
| products → bill_of_materials (`product_id`) | 1:N | un bien terminado tiene varias versiones de BOM |
| bill_of_materials → bom_components | 1:N | cabecera → líneas de material |
| products → bom_components (`component_product_id`) | 1:N | un componente aparece en muchas BOM |
| **`bill_of_materials` ⟷ `products` (vía `bom_components`)** | **N:M** | **una BOM usa muchos componentes; un componente es usado por muchas BOM** |
| routings → routing_operations | 1:N | cabecera → pasos secuenciales |
| work_centers → routing_operations | 1:N | un centro ejecuta muchas operaciones teóricas |
| work_centers → production_order_operations | 1:N | un centro ejecuta muchas operaciones reales (carga) |
| products → production_orders (`product_id`) | 1:N | un bien terminado se fabrica en muchas órdenes |
| bill_of_materials → production_orders (`bom_id`) | 1:N | versión de BOM usada por varias órdenes |
| routings → production_orders (`routing_id`) | 1:N (nullable) | ruta usada; puede no especificarse |
| sales_orders → production_orders (`sales_order_id`) | 1:N (nullable) | **MTO opcional**; `NULL` = fabricación a stock |
| production_orders → production_order_operations | 1:N | orden → operaciones congeladas |
| production_order_operations → material_consumption | 1:N (nullable) | consumo originado por paso |
| production_orders → material_consumption | 1:N | consumo real de la orden |
| bill_of_materials → material_consumption (vía `bom_components`) | 1:N | comparación plan vs. real |
| production_orders → production_output | 1:N | salida real (posibles salidas parciales) |
| production_orders → quality_inspections | 1:N (nullable) | ganchos de inspección |
| production_order_operations → quality_inspections | 1:N (nullable) | inspección en proceso |
| production_order_operations → production_shifts | 1:N | turnos de trabajo de la operación (uno activo como máximo) |
| production_shifts → operation_delays | 1:N | atrasos justificados ocurridos en el turno |
| delay_reasons → operation_delays | 1:N | motivo reutilizable aplicado a muchos atrasos |
| companies → delay_reasons | 1:N | catálogo de motivos por empresa |
| production_shifts → delay_reasons (`production_shift_id`) | 1:N (nullable) | motivos personalizados creados en el turno |
| companies → maintenance_tickets | 1:N | aislamiento multiempresa de tickets correctivos |
| work_centers → maintenance_tickets (`work_center_id`) | 1:N | tickets correctivos de una máquina/línea |
| production_order_operations → maintenance_tickets (`po_operation_id`) | 1:N (nullable) | operación activa al escalar el incidente |
| operation_delays → maintenance_tickets (`operation_delay_id`) | 1:1 (nullable) | un evento de parada escalado genera como máximo un ticket |
| delay_reasons → maintenance_tickets (`cause_reason_id`) | 1:N (nullable) | causa clasificada del ticket |
| companies → preventive_maintenance_orders | 1:N | aislamiento multiempresa del plan preventivo |
| work_centers → preventive_maintenance_orders (`work_center_id`) | 1:N | plan preventivo por máquina |
| maintenance_tickets → preventive_maintenance_orders (`source_ticket_id`) | 1:N (nullable) | tickets de desgaste que sustentan órdenes preventivas |
| companies → threshold_settings | 1:N | configuración de umbrales por empresa (US-08) |
| companies → role_permissions | 1:N | matriz rol×módulo×acción vigente por empresa (FR-22) |
| companies → role_users_* (seis tablas) | 1:N por tabla | identidades demo separadas por rol (US-12) |
| role_users_* → rol resuelto | N:1 lógico | una cuenta puede pertenecer a varias tablas y resuelve varios roles; el rol activo se elige entre ellos |
| production_orders → order_stations | 1:N | estaciones derivadas y dotación editable por orden (US-14) |
| work_centers → order_stations | 1:N | una estación/máquina aparece en muchas órdenes |
| hr_employees → order_stations (`operator_ext_hr_employee_ids`) | 1:N (puente de solo lectura) | operadores asignados por estación y orden |

`companies`, `units_of_measure` y `warehouses` aparecen como destinos FK (`1:N` cada uno) desde las tablas operativas que los referencian.

---

## 5. Diagrama ERD (Mermaid)

```mermaid
erDiagram
    companies ||--o{ products : "owns"
    companies ||--o{ warehouses : "owns"
    companies ||--o{ work_centers : "owns"
    companies ||--o{ bill_of_materials : "owns"
    companies ||--o{ routings : "owns"
    companies ||--o{ production_orders : "owns"
    units_of_measure ||--o{ products : "base_uom"
    units_of_measure ||--o{ bom_components : "uom"
    units_of_measure ||--o{ material_consumption : "uom"
    units_of_measure ||--o{ production_output : "uom"

    products ||--o{ bill_of_materials : "finished_good"
    products ||--o{ bom_components : "component"
    products ||--o{ routings : "manufactured"
    products ||--o{ production_orders : "produced"
    products ||--o{ material_consumption : "consumed"
    products ||--o{ production_output : "output"

    bill_of_materials ||--o{ bom_components : "has_lines"
    bill_of_materials ||--o{ production_orders : "referenced_by"
    routings ||--o{ routing_operations : "has_steps"
    work_centers ||--o{ routing_operations : "performs"
    work_centers ||--o{ production_order_operations : "executes"

    sales_orders ||--o{ production_orders : "MTO_optional"

    production_orders ||--o{ production_order_operations : "schedules"
    production_orders ||--o{ material_consumption : "consumes"
    production_orders ||--o{ production_output : "produces"
    production_order_operations ||--o{ material_consumption : "originates"
    routing_operations ||--o{ production_order_operations : "snapshot_of"
    production_order_operations ||--o{ production_shifts : "worked_in"
    production_shifts ||--o{ operation_delays : "has_delays"
    delay_reasons ||--o{ operation_delays : "justifies"
    companies ||--o{ delay_reasons : "owns"
    production_shifts ||--o{ delay_reasons : "creates_custom"

    warehouses ||--o{ material_consumption : "source"
    warehouses ||--o{ production_output : "destination"
    warehouses ||--o{ work_centers : "wip_default"

    production_orders ||--o{ quality_inspections : "inspected_by"
    production_order_operations ||--o{ quality_inspections : "inspected_by"

    companies ||--o{ maintenance_tickets : "owns"
    work_centers ||--o{ maintenance_tickets : "has_failures"
    production_order_operations ||--o{ maintenance_tickets : "escalated_from"
    operation_delays ||--o| maintenance_tickets : "escalates_to"
    delay_reasons ||--o{ maintenance_tickets : "caused_by"
    companies ||--o{ preventive_maintenance_orders : "owns"
    work_centers ||--o{ preventive_maintenance_orders : "plans"
    maintenance_tickets ||--o{ preventive_maintenance_orders : "justifies"

    companies ||--o{ threshold_settings : "configures"
    companies ||--o{ role_permissions : "grants"
    companies ||--o{ role_users_plant_manager : "has_role_member"
    companies ||--o{ role_users_planner : "has_role_member"
    companies ||--o{ role_users_production_engineer : "has_role_member"
    companies ||--o{ role_users_supervisor : "has_role_member"
    companies ||--o{ role_users_operator : "has_role_member"
    companies ||--o{ role_users_maintenance : "has_role_member"

    companies {
        uuid id PK
        string name
        string tax_id
    }
    units_of_measure {
        uuid id PK
        string code
        string name
    }
    products {
        uuid id PK
        uuid company_id FK
        string code
        enum product_type
        uuid uom_id FK
    }
    warehouses {
        uuid id PK
        uuid company_id FK
        string code
        enum warehouse_type
    }
    sales_orders {
        uuid id PK
        uuid company_id FK
        string order_number
        boolean make_to_order
    }
    bill_of_materials {
        uuid id PK
        uuid company_id FK
        uuid product_id FK
        string version
        numeric base_quantity
        enum status
    }
    bom_components {
        uuid id PK
        uuid bom_id FK
        uuid component_product_id FK
        numeric quantity_per_unit
        uuid uom_id FK
        numeric scrap_percentage
    }
    work_centers {
        uuid id PK
        uuid company_id FK
        string code
        string station_type
        numeric capacity_per_day_minutes
        numeric efficiency_factor
        integer recommended_maintenance_frequency_days
    }
    routings {
        uuid id PK
        uuid company_id FK
        uuid product_id FK
        string version
        enum status
    }
    routing_operations {
        uuid id PK
        uuid routing_id FK
        uuid work_center_id FK
        integer sequence
        numeric setup_time_minutes
        numeric run_time_per_unit_minutes
    }
    production_orders {
        uuid id PK
        uuid company_id FK
        string order_number
        uuid product_id FK
        uuid bom_id FK
        uuid routing_id FK
        uuid sales_order_id FK
        uuid warehouse_id FK
        numeric quantity_planned
        enum status
        enum priority
        boolean is_critical_urgent
        string scheduled_start_time
        string scheduled_end_time
        date planned_start_date
        date planned_end_date
    }
    production_order_operations {
        uuid id PK
        uuid production_order_id FK
        uuid routing_operation_id FK
        uuid work_center_id FK
        integer sequence
        enum status
        numeric planned_time_minutes
        numeric actual_time_minutes
        numeric delay_time_minutes
        numeric quantity_completed
        timestamp started_at
        timestamp completed_at
    }
    production_shifts {
        uuid id PK
        uuid po_operation_id FK
        uuid operator_id FK
        integer shift_number
        enum status
        timestamp started_at
        timestamp ended_at
        numeric quantity_counted
    }
    delay_reasons {
        uuid id PK
        uuid company_id FK
        string label
        enum origin
        enum scope
        uuid production_shift_id FK
        boolean active
    }
    operation_delays {
        uuid id PK
        uuid po_operation_id FK
        uuid production_shift_id FK
        uuid delay_reason_id FK
        timestamp started_at
        timestamp ended_at
        numeric duration_minutes
        enum status
    }
    material_consumption {
        uuid id PK
        uuid production_order_id FK
        uuid po_operation_id FK
        uuid component_product_id FK
        uuid bom_component_id FK
        uuid warehouse_id FK
        numeric quantity_consumed
    }
    production_output {
        uuid id PK
        uuid production_order_id FK
        uuid product_id FK
        uuid warehouse_id FK
        numeric quantity_produced
        numeric scrap_quantity
    }
    quality_inspections {
        uuid id PK
        enum inspection_type
        uuid production_order_id FK
        uuid po_operation_id FK
        enum status
    }
    maintenance_tickets {
        uuid id PK
        uuid company_id FK
        string ticket_code
        uuid work_center_id FK
        uuid po_operation_id FK
        uuid operation_delay_id FK
        enum priority
        date scheduled_start_date
        date scheduled_end_date
        enum ticket_status
        boolean escalated_to_maint
        string technician_ext_hr_employee_id
        timestamp intervention_started_at
        timestamp resolved_at
        numeric downtime_minutes
    }
    preventive_maintenance_orders {
        uuid id PK
        uuid company_id FK
        string order_code
        uuid work_center_id FK
        uuid source_ticket_id FK
        date planned_date
        date scheduled_start_date
        date scheduled_end_date
        enum status
        timestamp completed_at
        numeric downtime_minutes
    }
    threshold_settings {
        uuid id PK
        uuid company_id FK
        enum indicator
        numeric threshold
        enum comparison
        timestamp updated_at
    }
    role_permissions {
        uuid id PK
        uuid company_id FK
        enum role
        enum module
        enum action
        boolean allowed
        timestamp updated_at
    }
    role_users_plant_manager {
        uuid id PK
        uuid company_id FK
        string username
        string password
        string display_name
        string module_home
        timestamp created_at
    }
    role_users_supervisor {
        uuid id PK
        uuid company_id FK
        string username
        string password
        string display_name
        string module_home
        timestamp created_at
    }
    role_users_planner {
        uuid id PK
        uuid company_id FK
        string username
        string password
        string display_name
        string module_home
        timestamp created_at
    }
    role_users_production_engineer {
        uuid id PK
        uuid company_id FK
        string username
        string password
        string display_name
        string module_home
        timestamp created_at
    }
    role_users_operator {
        uuid id PK
        uuid company_id FK
        string username
        string password
        string display_name
        string module_home
        timestamp created_at
    }
    role_users_maintenance {
        uuid id PK
        uuid company_id FK
        string username
        string password
        string display_name
        string module_home
        timestamp created_at
    }
    order_stations {
        uuid id PK
        uuid company_id FK
        uuid production_order_id FK
        uuid work_center_id FK
        integer sequence
        string[] operator_ext_hr_employee_ids
        enum source
        timestamp created_at
        timestamp updated_at
    }
```

Las seis relaciones `has_role_member` no son excluyentes: un mismo `username` puede figurar en varias tablas, `rolesForUsername()` resuelve el conjunto completo y el rol activo se elige entre esos roles desde el menú superior.

---

## 6. Variables y Tablas Críticas

### 6.1 Impulsores operativos centrales

| Tabla/Variable | Justificación |
|---|---|
| `production_orders` | Entidad pivote: sin ella no hay ejecución, trazabilidad ni vínculo MTO/comercial. Determina el estado global del negocio de fabricación. |
| `bill_of_materials` + `bom_components` | Definen el consumo teórico y la estructura de costos; cualquier error se propaga a inventario y márgenes. |
| `material_consumption` | Registro real de consumo: nexo entre ejecución y descuento de inventario; base del análisis plan vs. real. |

### 6.2 Restricciones de capacidad y secuencia

| Tabla/Variable | Justificación |
|---|---|
| `work_centers.capacity_per_day_minutes` | Fija el techo de capacidad; base del cálculo de carga y detección de cuellos de botella. |
| `routing_operations.sequence`, `setup_time_minutes`, `run_time_per_unit_minutes` | Definen el orden obligatorio y el tiempo estándar; habilitan el cálculo de `planned_time_minutes` y la detección de violaciones de secuencia. |

### 6.3 Variables de trazabilidad aguas abajo

| Variable | Tabla | Significado en el negocio |
|---|---|---|
| `quantity_planned` | `production_orders` | Meta de producción del lote. |
| `quantity_consumed` | `material_consumption` | Consumo real; comparado con `bom_components.quantity_per_unit` revela mermas/ineficiencias. |
| `quantity_produced` | `production_output` | Salida real; confrontada con `quantity_planned` arroja cumplimiento y rendimiento. |
| `actual_time_minutes` | `production_order_operations` | Tiempo efectivo real (excluye atrasos); contra `planned_time_minutes` mide eficiencia y desviación de estándar. |
| `delay_time_minutes` | `production_order_operations` | Tiempo total justificado por atrasos; explica la diferencia entre tiempo transcurrido y tiempo efectivo. |
| `quantity_counted` | `production_shifts` | Piezas del turno actual; se reinicia en cada turno y alimenta el acumulado. |
| `quantity_completed` | `production_order_operations` | Acumulado por operación a través de todos los turnos; no se reinicia. |
| `duration_minutes` | `operation_delays` | Duración de cada atraso justificado; insumo del tiempo efectivo y del análisis de causas. |

**Indicadores derivados (no persistidos, calculados en UI):** *Yield* = `SUM(quantity_produced) / quantity_planned`; *Scrap rate* = `scrap_quantity / (quantity_produced + scrap_quantity)`; *Consumption variance* = (`quantity_consumed` − `quantity_planned × quantity_per_unit`) / teórico.

### 6.4 Mantenimiento y disponibilidad

| Variable | Tabla | Significado en el negocio |
|---|---|---|
| `ticket_status` | `maintenance_tickets` | Estado del ciclo correctivo (`open → in_progress → resolved`); gobierna la bandeja y la disponibilidad de la máquina. |
| `priority` | `maintenance_tickets` | Orden de atención; el escalamiento desde piso entra como `urgent`. |
| `downtime_minutes` | `maintenance_tickets` | Parada real de la máquina por avería; alimenta OEE y paradas acumuladas de US-08. |
| `intervention_started_at` / `resolved_at` | `maintenance_tickets` | Marcas de la intervención; permiten calcular el tiempo de respuesta y el tiempo de reparación. |
| `planned_date` | `preventive_maintenance_orders` | Fecha objetivo de la preventiva; base del calendario de mantenimiento. |
| `downtime_minutes` | `preventive_maintenance_orders` | Parada real de la preventiva; se distingue de la correctiva en los análisis de disponibilidad. |

**Indicadores derivados (no persistidos):** *Desgaste de la máquina* = frecuencia de fallos y paradas acumuladas por período; *Tiempo medio de reparación (MTTR)* = promedio de `downtime_minutes` de tickets resueltos; *Disponibilidad* = (`planned_time_minutes` − `Σ operation_delays.duration_minutes` − `Σ maintenance_tickets.downtime_minutes`) / `planned_time_minutes`. El desgaste es un indicador de contexto operativo, no una evaluación de personas.

### 6.5 Panel de planta (US-08) y balance de líneas (US-11)

| Variable derivada | Fuente | Significado en el negocio |
|---|---|---|
| `availability` | `planned_time_minutes`, `operation_delays`, `maintenance_tickets.downtime_minutes` | Fracción del tiempo planificado sin paradas; componente del OEE, sin duplicar paradas. |
| `performance` | `quantity_completed`, `run_time_per_unit_minutes`, `quantity_planned` | Ritmo real frente al estándar; componente del OEE. |
| `quality` | `quantity_completed`, `scrap_quantity` | Proporción conforme de la producción; componente del OEE. |
| `oee` | `availability × performance × quality` | Eficiencia global del centro en el período. |
| `load` | `Σ planned_time_minutes`, `días hábiles × capacity_per_day_minutes × efficiency_factor` | Carga del centro frente a su capacidad efectiva del período. |
| `utilization` | `Σ planned_time_minutes`, `días hábiles × capacity_per_day_minutes × efficiency_factor` | Uso de la capacidad efectiva del período; base del cuello de botella. |
| `bottleneck` | `utilization` por centro | Centro con utilización ≥ 95% que limita la línea; desempate por utilización, carga e id. La alerta superior solo se activa si existe al menos un centro en este estado. |

**Reglas**
- `availability`, `performance` y `quality` se acotan a `[0, 1]`; `oee` nunca supera `1`.
- `load` puede superar `1` para señalar sobrecarga; el panel debe destacarlo.
- `capacity_minutes(work_center, period) = business_days(period) × capacity_per_day_minutes × efficiency_factor`; los días hábiles excluyen sábados y domingos.
- Los estados de utilización son Normal (`[0, 0.75)`) en verde, Ajustada (`[0.75, 0.95)`) en ámbar y Cuello crítico / Sobrecarga (`[0.95, ∞)`) en rojo. No hay intervalo sin clasificar entre 94 % y 95 %. Si ningún centro llega al 95%, la vista muestra “Línea balanceada · Sin cuellos de botella críticos”.
- Las reasignaciones sugeridas requieren el mismo `station_type` en origen y destino. La demo tiene 10 centros de trabajo; el ejemplo de balance usa 5 tipos y 2 estaciones de Soldadura (Soldadura 1 y Soldadura 2).
- No existe `lineBalanceRequest`: la aceptación de una sugerencia es simulada, solo marca la fila en la vista y no escribe en `erp.manufacturing.v2`.
- Los indicadores se calculan por centro de trabajo y período; nunca por operador.
- `detectBottlenecks` devuelve una lista ordenada, no un ranking de personas.

### 6.6 Roles, calendario, estaciones y mantenimiento programado (US-12 a US-15)

| Variable derivada | Fuente | Significado en el negocio |
|---|---|---|
| `authenticated_role` | tabla `role_users_*` correspondiente a la cuenta del login | Único rol de la sesión; determina `MODULE_ACCESS`, la matriz FR-22 y el módulo de inicio. |
| `preview_role` | "Ver como" de `plant_manager` | Rol previsualizado de forma temporal; no reemplaza la identidad ni amplía permisos. |
| `permission_matrix` | `role_permissions` | Celda `(role, module, action)` consultada por UI y store antes de cada operación. |
| `calendarState` | memoria de sesión | Mes, filtros, arrastre y foco; nunca se persisten en `erp.manufacturing.v2`. |
| `pendingSchedulingOrders` | `production_orders.planned_start_date` / `planned_end_date` | Órdenes sin rango asignado o con rango inválido, visibles para supervisor/planner/jefa. |
| `effectiveMaintenanceEnd` | `scheduled_end_date` + fecha actual + `resolved_at` | Fecha visible de vencimientos y resoluciones; no altera la fecha programada original. |
| `order_stations` | `deriveBomStations` + edición de supervisión | Estación por `work_center`, secuencia y dotación por orden; precargada al liberar y editable solo en `#/supervision`. |
| `critical_urgent` | `production_orders.is_critical_urgent` | Prioridad visual en el calendario, independiente de `priority`. |

**Reglas**
- `capacityFor` / `effectiveDailyCapacity` de `src/domain/capacity.js` siguen siendo la única fuente de capacidad; `deriveBomStations` solo calcula secuencias y tiempos estándar.
- Las fechas de mantenimiento visibles se calculan por rol y por día; el calendario sincroniza exactamente los mismos registros que los tres bloques del panel.
- La resolución de una mantención es terminal: bloquea reprogramación, reasignación y nueva resolución; el borrado solo existe desde “Histórico” y usa `ConfirmDialog.js`.

---

## 7. Ética de Datos, Privacidad y Gestión de Sesgos

### 7.1 Sesgo en el seguimiento del desempeño laboral

`production_order_operations.operator_id` / `actual_time_minutes`, `production_shifts.operator_id` / `quantity_counted`, `operation_delays.corrected_by` y `material_consumption.consumed_by` / `production_output.recorded_by` permiten construir métricas de productividad individual. Riesgos y controles:

- **Riesgo de sesgo:** comparar operadores por tiempo real sin normalizar por tipo de máquina, complejidad del producto, turno o antigüedad penaliza injustamente a quien recibe trabajo más difícil.
- **Control de diseño:** las vistas de análisis de MVP agregan por **centro de trabajo / operación**, no por persona. Cualquier vista individual requiere aprobación explícita y se etiqueta como "solo contexto operacional, no evaluación de desempeño".
- **Minimización:** `operator_id` es nullable y se captura solo cuando el proceso de negocio lo exige; el prototipo de MVP no expone rankings de operadores.
- **Transparencia:** los usuarios deben saber que los tiempos se registran; el reporte de tiempo se presenta como dato de proceso, no como vigilancia.
- **Turnos y atrasos:** `production_shifts` y `operation_delays` existen para calcular tiempo efectivo y explicar demoras, no para rankear operadores; los motivos personalizados se limitan al turno y no se usan como evaluación de desempeño.

### 7.2 Integridad de reportes de merma, seguridad e inventario

- **Merma (`scrap_quantity`)**: debe capturarse a nivel de operación **y** de salida, con motivo obligatorio cuando `scrap_quantity > 0`, para evitar que la merma "desaparezca" y distorsione costos y rendimiento.
- **Seguridad**: los eventos de merma/incidente deben quedar inmutables (append-only) y con marca de autor (`consumed_by` / `recorded_by`) para auditoría; nunca borrar un registro de consumo o salida.
- **Discrepancias de inventario**: la conciliación `bom_components` (teórico) vs. `material_consumption` (real) vs. movimiento de `warehouses` debe ser visible y trazable; se prohíbe ajustar cantidades silenciosamente. Toda corrección se modela como un nuevo registro con justificación, preservando la historia.
- **Sesgo de reporte**: si los operadores perciben que reportar merma los penaliza, subreportarán. La política de UX debe desacoplar el reporte de merma del desempeño individual (ver §7.1).

### 7.3 Mantenimiento: contexto de máquina, no vigilancia del técnico

`maintenance_tickets.technician_ext_hr_employee_id`, `intervention_started_at` y `resolved_at` permiten medir tiempos de respuesta y reparación. Riesgos y controles:

- **Riesgo de sesgo:** usar los tiempos del técnico para rankear personas ignora la complejidad de la avería, la disponibilidad de repuestos y la carga simultánea de máquinas.
- **Control de diseño:** los indicadores de mantenimiento se agregan por **máquina / centro de trabajo**; no se exponen rankings individuales de técnicos. Cualquier vista individual se etiqueta como "solo contexto operacional".
- **Minimización:** el vínculo con RR.HH. se limita a un identificador de solo lectura; no se duplican datos personales en el módulo.
- **Transparencia:** el registro de tiempos se presenta como trazabilidad de la intervención y de la disponibilidad de la planta, no como evaluación de desempeño.
- **Reporte de fallos:** `reported_by` no debe usarse para penalizar a quien reporta; reportar una avería es un acto de seguridad operativa y se desacopla del desempeño individual.

### 7.4 Panel de planta y balance de líneas: agregación por centro

`threshold_settings`, `role_permissions` y los indicadores derivados de US-08/US-11 permiten analizar la planta y la línea, no a las personas.

- **Riesgo de sesgo:** atribuir un OEE bajo o un cuello de botella a un operador ignora la máquina, la ruta, la demanda y el turno.
- **Control de diseño:** todos los indicadores se agregan por **centro de trabajo / operación**; no se generan rankings individuales.
- **Minimización:** los permisos por rol son una simulación de UX; no se almacenan datos personales adicionales.
- **Transparencia:** los umbrales y alarmas son configuración operativa visible, no evaluación de desempeño.
- **Integridad:** la exportación del reporte conserva la agregación por centro y no permite desagregar por operador.

### 7.5 Privacidad por rol en US-12 a US-15

- Nombres reales de `hr_employees`: solo `supervisor` y `plant_manager`; `planner`, `production_engineer`, `operator` y `maintenance` ven iniciales o “[Rol]”.
- Nombres de técnicos de mantenimiento: solo `maintenance` y `plant_manager`; los demás roles ven máquina, estado y duración, nunca el nombre.
- `display_name` de las tablas `role_users_*` es información demo y nunca se usa para evaluación de desempeño.
- El editor de estaciones muestra operarios como dotación operativa; no genera rankings ni expone tiempos individuales.
- El popup de resolución usa `new Date()` como marca inicial editable; la marca final queda como trazabilidad de la intervención, no como métrica de persona.

---

## 8. Reglas de Validación Consolidadas

- `bom_components.bom_id` + `component_product_id`: único; `quantity_per_unit > 0`.
- `bill_of_materials.product_id`: debe ser `finished_good`; `base_quantity > 0`.
- `routing_operations.sequence`: entero ≥ 10, estrictamente creciente dentro de `routing_id`.
- `production_orders`: transiciones de `status` restringidas a `planned → released → in_progress → completed`; `cancelled` alcanzable desde cualquier estado no terminal; el salto inverso no se permite sin evento explícito.
- `production_orders.quantity_planned > 0`; `actual_end_date >= actual_start_date`.
- `material_consumption.quantity_consumed > 0`; `production_output.quantity_produced > 0`.
- Toda FK nullable (`sales_order_id`, `routing_id`, `po_operation_id`, `bom_component_id`) debe ser explícitamente `NULL` cuando el vínculo no existe; **no** usar valores centinela.
- Borrado en cascada: `bill_of_materials → bom_components`, `routings → routing_operations`, `production_orders → production_order_operations`.
- Borrado restringido: no eliminar `products` / `warehouses` con documentos operativos dependientes.
- `production_shifts`: `shift_number ≥ 1` y único por operación; como máximo un turno `in_progress` por operador y por operación; `quantity_counted ≥ 0`; `ended_at ≥ started_at`.
- `operation_delays`: como máximo un atraso `open` por operación; `delay_reason_id` obligatorio y activo; `ended_at ≥ started_at`; `duration_minutes ≥ 0` y calculada al cerrar; `status = open` ⇔ `ended_at IS NULL`.
- `delay_reasons`: `label` no vacío y único por empresa sin distinguir mayúsculas; `predefined ⇒ scope = global`; `custom ⇒ scope = shift` con `production_shift_id` obligatorio.
- `production_order_operations.quantity_completed` y `production_shifts.quantity_counted` rechazan valores negativos o no numéricos; se conserva el último valor válido.
- `production_order_operations.actual_time_minutes ≥ 0` y se recalcula al corregir atrasos; `completed_at` se fija una sola vez (sin doble cierre).
- `maintenance_tickets.operation_delay_id`: único cuando no es `NULL`; un evento de parada no puede originar dos tickets.
- `maintenance_tickets`: como máximo un ticket `in_progress` por `work_center_id`; `ticket_status = in_progress` ⇒ técnico e `intervention_started_at` no nulos.
- `maintenance_tickets.ticket_status = resolved` ⇒ `resolved_at`, `downtime_started_at`, `downtime_ended_at` y `downtime_minutes` no nulos; `resolved_at ≥ intervention_started_at`; `downtime_ended_at ≥ downtime_started_at`; `downtime_minutes ≥ 0`.
- `maintenance_tickets`: un ticket `resolved` no se reabre ni se elimina; una nueva incidencia genera un ticket nuevo.
- `maintenance_tickets.priority` restringido a `urgent | high | normal`; el escalamiento de US-07 crea `urgent` y `escalated_to_maint = true`.
- `preventive_maintenance_orders.status`: transiciones permitidas `planned → in_progress → completed`; `cancelled` solo desde `planned` o `in_progress`; `completed` ⇒ `completed_at` no nulo; `downtime_minutes ≥ 0`.
- `preventive_maintenance_orders` no reabre ni reemplaza su `source_ticket_id`; el ticket de origen se conserva como trazabilidad.
- `production_orders.planned_end_date ≥ planned_start_date` cuando ambas existen; `updatePlannedDates` rechaza fechas no ISO y conserva el último valor válido.
- `threshold_settings`: `(company_id, indicator)` único; `oee | load | fulfillment` ⇒ `threshold ∈ [0, 1]`; `downtime` ⇒ `threshold ≥ 0` y `comparison = gt`.
- `role_permissions`: `(company_id, role, module, action)` único; `plant_manager` ⇒ todas las celdas `Sí` de FR-22; el resto de roles sigue la matriz por módulo y acción, con `configure_thresholds` restringido a `plant_manager`.
- Los valores de OEE, carga, utilización y cuello de botella son derivados y no se persisten en ninguna colección.
- `work_centers.station_type` es obligatorio y limita las reasignaciones de US-11 a pares del mismo tipo; las confirmaciones de la vista no generan registros.
- `work_centers.recommended_maintenance_frequency_days`, si existe, es entero ≥ 1 y solo lo editan `maintenance` y `plant_manager` (AC-68).
- `role_users_*`: `username` en minúsculas y único por tabla; una cuenta demo por rol con las credenciales literales de FR-13; no existen `usuario`, `test` ni `doble`.
- `role_permissions.role` incluye los seis roles canónicos; `maintenance` ve y reporta incidentes, y solo `plant_manager` y `maintenance` toman/cierran tickets; solo `plant_manager` y `planner` liberan, reprograman o cancelan órdenes.
- `MODULE_ACCESS` (AC-51): `production_engineer` con `dashboard`, `bom`, `line-balance` y `plant` solo lectura; supervisor sin `orders`; operator exactamente `['operator', 'scheduling']` sin pestaña “Listado”; maintenance exactamente `['maintenance', 'scheduling']`; `roles` solo para `plant_manager`.
- Toda mutación del store comprueba `(authenticated_role, module, action)` en `role_permissions` antes de escribir y devuelve `{ ok: false, reason: 'permission-denied' }` si la celda no está permitida; la UI oculta la acción.
- `production_orders.priority` incluye `urgent`; `is_critical_urgent` es booleano derivado de la marca explícita, no del valor de `priority`.
- `scheduled_start_time` / `scheduled_end_time`: `HH:mm` válido, end > start; se aplican a cada día del rango seleccionado en el calendario.
- `maintenance_tickets.scheduled_end_date ≥ scheduled_start_date`; un ticket sin ambas fechas no aparece en el calendario ni en “Activos”.
- `preventive_maintenance_orders`: si `scheduled_start_date` o `scheduled_end_date` faltan al hidratar, se derivan de `planned_date` sin cambiar la versión `2`.
- `order_stations`: `(production_order_id, work_center_id, sequence)` único; `sequence ≥ 10`; `source = bom_derived | manual`; editor solo desde `#/supervision`.
- Una mantención resuelta/completada es inmutable: `resolveScheduledMaintenance` falla si el evento ya está cerrado y `deleteResolvedMaintenance` solo opera desde “Históricos” con rol `maintenance`.
- Programar desde ticket pasa el ticket a `in_progress` y la máquina a `fault`; una preventiva nunca se resuelve por vencimiento del plazo (AC-69/AC-72).
- `calendarState`, `focusOrderId` y las fechas visibles vencidas son derivados/transitorios: no se persisten en `erp.manufacturing.v2`.
- `createUserWithRoles` admite como máximo seis roles canónicos únicos; la contraseña inicial es siempre el `username` y el alta se persiste una sola vez.
- `removeRoleUser` elimina una sola tabla y rechaza `last-plant-manager` sin mutar el snapshot; `changeUserPassword` actualiza todas las tablas que comparten `username` y valida la credencial anterior antes de persistir (AC-88/AC-90).
- FR-21/US-16: `createFixtureSnapshot()` y `resetDemoData()` usan `demo-dates.js` para fechas relativas y reconstruyen sin huérfanos ni duplicados el dataset de la sección §3.30: 13 productos, 4 BOM de hasta 4 niveles, 10 centros con uno inactivo, 12 RR.HH., 40 órdenes (4 abiertas sin fechas), 5 turnos pendientes, 3 atrasos abiertos y 8 cerrados, 15 tickets, 5 preventivas y 6 credenciales exactas; `demo-volume-500` se genera solo bajo demanda. AC-120 a AC-126 y AC-133 a AC-135 permanecen Pendiente hasta su verificación.
