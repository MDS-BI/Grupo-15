import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { RoleAdminPanel } from '../../src/components/RoleAdminPanel.js';
import { RoleAccessPanel } from '../../src/components/RoleAccessPanel.js';
import { ManufacturingStore } from '../../src/data/ManufacturingStore.js';
import { mountToastRegion } from '../../src/components/Toast.js';
import { CANONICAL_ROLES } from '../../src/domain/role-access.js';
import { SNAPSHOT_KEY } from '../../src/data/persistence.js';

const EXPECTED_USERS = {
  plant_manager: 'jefa',
  planner: 'planificador',
  production_engineer: 'ingeniero',
  supervisor: 'supervisor',
  operator: 'operador',
  maintenance: 'mantencion',
};

function memoryStorage() {
  const data = new Map();
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
    clear: () => data.clear(),
  };
}

let dom;
let storage;
let store;

function submit(form) {
  form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
}

function roleSelect(form) {
  return form.querySelector('[data-role="admin-new-role"]');
}

function roleSelects(form) {
  return [...form.querySelectorAll('[data-role="admin-new-role"]')];
}

function addRoleRow(form) {
  form.querySelector('[data-role="admin-add-role"]').click();
  return roleSelects(form);
}

function countUsername(username) {
  return CANONICAL_ROLES.flatMap((role) => store.roleUsersFor(role)).filter(
    (row) => row.username === username,
  );
}

beforeEach(() => {
  dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.localStorage = dom.window.localStorage;
  storage = memoryStorage();
  store = new ManufacturingStore({ storage });
  store.setSessionRole('plant_manager', 'plant_manager');
  mountToastRegion();
  document.body.append(RoleAdminPanel({ store }));
});

afterEach(() => {
  dom.window.close();
  delete globalThis.window;
  delete globalThis.document;
  delete globalThis.localStorage;
  vi.restoreAllMocks();
});

describe('Panel de administración de roles', () => {
  it('muestra las seis tablas con una cuenta demo por rol', () => {
    const tables = [...document.querySelectorAll('[data-role="admin-user-table"]')];
    expect(tables).toHaveLength(6);
    expect(tables.map((table) => table.dataset.roles).sort()).toEqual([...CANONICAL_ROLES].sort());
    for (const table of tables) {
      expect(table.textContent).toContain(EXPECTED_USERS[table.dataset.roles]);
    }
    const usernames = [...document.querySelectorAll('.role-admin__user-chip')].map(
      (chip) => chip.dataset.username,
    );
    for (const legacy of ['usuario', 'test', 'doble']) {
      expect(usernames).not.toContain(legacy);
    }
  });

  it('ofrece filas de rol con botón + hasta seis, sin duplicados y con baja de fila', () => {
    const form = document.querySelector('[data-role="admin-add-form"]');
    const rowsHost = form.querySelector('[data-role="admin-role-rows"]');

    expect(roleSelects(form)).toHaveLength(1);
    expect(rowsHost).toBeTruthy();
    expect([...roleSelect(form).options].map((option) => option.value).sort()).toEqual(
      [...CANONICAL_ROLES].sort(),
    );
    expect(form.querySelector('[data-role="admin-add-role"]').textContent).toContain('+');

    let selects = addRoleRow(form);
    expect(selects).toHaveLength(2);
    expect(rowsHost.textContent).toContain('Rol 2');

    selects[0].value = 'operator';
    selects = addRoleRow(form);
    expect(selects).toHaveLength(3);
    for (const select of selects.slice(1)) {
      expect([...select.options].find((option) => option.value === 'operator').disabled).toBe(true);
    }

    while (roleSelects(form).length < 6) addRoleRow(form);
    expect(form.querySelector('[data-role="admin-add-role"]').disabled).toBe(true);
    form.querySelector('[data-role="admin-remove-role"]').click();
    expect(roleSelects(form)).toHaveLength(5);
    expect(form.querySelector('[data-role="admin-add-role"]').disabled).toBe(false);
  });

  it('agrega un usuario en todas las tablas elegidas, notifica y reinicia el formulario', () => {
    const form = document.querySelector('[data-role="admin-add-form"]');
    form.querySelector('[data-role="admin-new-username"]').value = '  Nueva  ';
    roleSelect(form).value = 'operator';
    const selects = addRoleRow(form);
    selects[1].value = 'maintenance';
    submit(form);

    expect(store.rolesForUsername('nueva')).toEqual(['operator', 'maintenance']);
    const rows = countUsername('nueva');
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(row.password).toBe('nueva');
    expect(
      document.querySelectorAll(
        '[data-role="admin-user-table"] .role-admin__user-chip[data-username="nueva"]',
      ),
    ).toHaveLength(2);
    expect(document.querySelector('#toast-region').textContent).toContain('Operador');
    expect(document.querySelector('#toast-region').textContent).toContain(
      'Encargado de Mantenimiento',
    );

    const persisted = JSON.parse(storage.getItem(SNAPSHOT_KEY));
    for (const role of ['operator', 'maintenance']) {
      expect(persisted.data[`role_users_${role}`]).toEqual(
        expect.arrayContaining([expect.objectContaining({ username: 'nueva', password: 'nueva' })]),
      );
    }
    for (const role of CANONICAL_ROLES.filter(
      (entry) => entry !== 'operator' && entry !== 'maintenance',
    )) {
      expect(persisted.data[`role_users_${role}`].some((row) => row.username === 'nueva')).toBe(
        false,
      );
    }

    expect(form.querySelector('[data-role="admin-new-username"]').value).toBe('');
    expect(roleSelects(form)).toHaveLength(1);
    expect(form.textContent).not.toContain('Rol 2');
  });

  it('rechaza un alta sin al menos un rol válido', () => {
    const form = document.querySelector('[data-role="admin-add-form"]');
    form.querySelector('[data-role="admin-new-username"]').value = 'sinrol';
    roleSelect(form).value = '';
    submit(form);

    expect(store.rolesForUsername('sinrol')).toEqual([]);
  });
});

describe('Asignación adicional de roles', () => {
  function assignForm() {
    return document.querySelector('[data-role="admin-assign-form"]');
  }

  function fillAssign(username, role) {
    const form = assignForm();
    form.querySelector('[data-role="admin-existing-username"]').value = username;
    form.querySelector('[data-role="admin-assign-role"]').value = role;
    return form;
  }

  it('autocompleta usuarios existentes y asigna un rol adicional persistido', () => {
    const form = assignForm();
    const input = form.querySelector('[data-role="admin-existing-username"]');
    expect(input.getAttribute('list')).toBe('admin-user-options');
    expect(
      [...document.querySelectorAll('#admin-user-options option')].map((option) => option.value),
    ).toContain('operador');

    submit(fillAssign(' operador ', 'maintenance'));

    expect(store.rolesForUsername('operador')).toEqual(['operator', 'maintenance']);
    expect(document.querySelector('#toast-region').textContent).toContain(
      'Encargado de Mantenimiento',
    );
    const persisted = JSON.parse(storage.getItem(SNAPSHOT_KEY));
    expect(persisted.data.role_users_maintenance.some((row) => row.username === 'operador')).toBe(
      true,
    );
    expect(input.value).toBe('');
  });

  it('rechaza asignar un rol duplicado sin mutar ni notificar éxito', () => {
    const assign = vi.spyOn(store, 'assignRoleToUser');
    const before = storage.getItem(SNAPSHOT_KEY);

    submit(fillAssign('operador', 'operator'));

    expect(assign).not.toHaveBeenCalled();
    expect(storage.getItem(SNAPSHOT_KEY)).toBe(before);
    expect(document.querySelector('#toast-region').textContent).not.toContain('Rol asignado');
  });

  it('quita solo el rol indicado y conserva los demás', async () => {
    submit(fillAssign('operador', 'maintenance'));
    const remove = document.querySelector('[data-remove-user="operador"][data-role="operator"]');
    expect(remove).toBeTruthy();
    remove.click();
    const dialog = await vi.waitFor(() => document.querySelector('[data-role="confirm-dialog"]'));
    dialog.querySelector('[data-role="confirm"]').click();
    await vi.waitFor(() =>
      expect(document.querySelector('[data-role="confirm-dialog"]')).toBeNull(),
    );

    expect(store.rolesForUsername('operador')).toEqual(['maintenance']);
    expect(
      document.querySelector('[data-role="admin-user-table"][data-roles="operator"]').textContent,
    ).not.toContain('operador');
    expect(
      document.querySelector('[data-role="admin-user-table"][data-roles="maintenance"]')
        .textContent,
    ).toContain('operador');
  });
});

describe('Configuración de roles integrada en Roles', () => {
  function mountAccess(currentRole, initialTab = 'config') {
    document.body.innerHTML = '';
    mountToastRegion();
    document.body.append(
      RoleAccessPanel({
        currentRole,
        username: EXPECTED_USERS[currentRole],
        store,
        modules: [{ id: 'orders', label: 'Órdenes' }],
        initialTab,
      }),
    );
  }

  it('ordena Configurar roles antes que Roles y lo activa por defecto', () => {
    document.body.innerHTML = '';
    mountToastRegion();
    document.body.append(
      RoleAccessPanel({
        currentRole: 'plant_manager',
        username: EXPECTED_USERS.plant_manager,
        store,
        modules: [{ id: 'orders', label: 'Órdenes' }],
      }),
    );

    const tabs = [...document.querySelectorAll('[data-role="role-tab"]')];
    expect(tabs.map((tab) => tab.dataset.tab)).toEqual(['config', 'roles']);
    expect(tabs.map((tab) => tab.getAttribute('aria-selected'))).toEqual(['true', 'false']);
    expect(document.querySelector('[data-panel="config"]').hidden).toBe(false);
    expect(document.querySelector('[data-panel="roles"]').hidden).toBe(true);
  });

  it('monta las seis tablas y el alta solo para plant_manager', () => {
    mountAccess('plant_manager');

    const configTab = document.querySelector('[data-role="role-tab"][data-tab="config"]');
    expect(configTab.disabled).toBe(false);
    expect(configTab.getAttribute('aria-selected')).toBe('true');
    expect(document.querySelectorAll('[data-role="admin-user-table"]')).toHaveLength(6);
    expect(document.querySelector('[data-role="admin-add-form"]')).toBeTruthy();
    expect(document.querySelector('[data-module="admin-roles"]')).toBeNull();
  });

  it('niega la administración a los otros cinco roles', () => {
    for (const role of CANONICAL_ROLES.filter((entry) => entry !== 'plant_manager')) {
      mountAccess(role);

      const configTab = document.querySelector('[data-role="role-tab"][data-tab="config"]');
      const configPanel = document.querySelector('[data-panel="config"]');
      expect(!configTab || configTab.disabled === true).toBe(true);
      expect(!configPanel || configPanel.hidden === true).toBe(true);
      expect(document.querySelectorAll('[data-role="admin-user-table"]')).toHaveLength(0);
      expect(document.querySelector('[data-role="admin-add-form"]')).toBeNull();
    }
  });

  it('muestra solo la tarjeta del rol autenticado', () => {
    mountAccess('production_engineer', 'roles');
    expect(
      [...document.querySelectorAll('[data-role-card]')].map((card) => card.dataset.roleCard),
    ).toEqual(['production_engineer']);
  });
});

describe('Baja confirmada de usuarios en Configurar roles', () => {
  function clickRemove(role, username) {
    const button = document.querySelector(`[data-remove-user="${username}"][data-role="${role}"]`);
    expect(button).toBeTruthy();
    button.click();
  }

  async function confirmRemoval() {
    const dialog = await vi.waitFor(() => {
      const found = document.querySelector('[data-role="confirm-dialog"]');
      expect(found).toBeTruthy();
      return found;
    });
    dialog.querySelector('[data-role="confirm"]').click();
    await vi.waitFor(() =>
      expect(document.querySelector('[data-role="confirm-dialog"]')).toBeNull(),
    );
  }

  it('muestra chips con Quitar en las seis tablas', () => {
    const tables = [...document.querySelectorAll('[data-role="admin-user-table"]')];
    expect(tables).toHaveLength(6);
    for (const table of tables) {
      const chips = [...table.querySelectorAll('.role-admin__user-chip')];
      expect(chips).toHaveLength(store.roleUsersFor(table.dataset.roles).length);
      for (const chip of chips) {
        const button = chip.querySelector('[data-remove-user]');
        expect(button.dataset.removeUser).toBe(chip.dataset.username);
        expect(button.dataset.role).toBe(table.dataset.roles);
      }
    }
  });

  it('no muta nada al cancelar la confirmación', async () => {
    const remove = vi.spyOn(store, 'removeRoleUser');
    const before = storage.getItem(SNAPSHOT_KEY);

    clickRemove('supervisor', 'supervisor');
    const dialog = await vi.waitFor(() => document.querySelector('[data-role="confirm-dialog"]'));
    dialog.querySelector('[data-role="cancel"]').click();
    await vi.waitFor(() =>
      expect(document.querySelector('[data-role="confirm-dialog"]')).toBeNull(),
    );

    expect(remove).not.toHaveBeenCalled();
    expect(storage.getItem(SNAPSHOT_KEY)).toBe(before);
    expect(store.rolesForUsername('supervisor')).toEqual(['supervisor']);
  });

  it('quita al confirmar, persiste y vuelve a renderizar', async () => {
    async function confirmWithRemove(role, username) {
      clickRemove(role, username);
      await confirmRemoval();
    }

    await confirmWithRemove('supervisor', 'supervisor');

    expect(store.rolesForUsername('supervisor')).toEqual([]);
    expect(document.querySelector('[data-role="admin-tables"]').textContent).not.toContain(
      'supervisor',
    );
    expect(
      [...document.querySelectorAll('#admin-user-options option')].map((option) => option.value),
    ).not.toContain('supervisor');
    expect(
      JSON.parse(storage.getItem(SNAPSHOT_KEY)).data.role_users_supervisor.some(
        (row) => row.username === 'supervisor',
      ),
    ).toBe(false);
  });

  it('rechaza la baja del último plant_manager sin mutar', async () => {
    const before = storage.getItem(SNAPSHOT_KEY);

    clickRemove('plant_manager', 'jefa');
    await confirmRemoval();

    expect(store.roleUsersFor('plant_manager').map((row) => row.username)).toEqual(['jefa']);
    expect(storage.getItem(SNAPSHOT_KEY)).toBe(before);
    expect(document.querySelector('#toast-region').textContent).toMatch(/último|plant_manager/i);
  });
});
