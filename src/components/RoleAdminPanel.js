import { el, escapeHtml } from './format.js';
import { showToast } from './Toast.js';
import { confirmDialog } from './ConfirmDialog.js';
import { CANONICAL_ROLES, roleLabel } from '../domain/role-access.js';

export function RoleAdminPanel({ store } = {}) {
  const roleOptions = (selected = '') =>
    CANONICAL_ROLES.map(
      (role) =>
        `<option value="${role}" ${role === selected ? 'selected' : ''}>${escapeHtml(roleLabel(role))}</option>`,
    ).join('');

  const root = el(`
    <section class="view admin-roles" data-role="admin-roles-view">
      <header class="view__header">
        <div>
          <p class="view__eyebrow">Sistema</p>
          <h1>Configurar roles</h1>
          <p class="view__subtitle">Altas, asignaciones y bajas persistidas en la demo.</p>
        </div>
      </header>
      <div class="role-admin__grid" data-role="admin-tables"></div>
      <div class="role-admin__forms">
        <form class="stack-form" data-role="admin-add-form">
          <h2>Agregar usuario</h2>
          <label>
            <span>Nombre de cuenta</span>
            <input type="text" name="username" autocomplete="off" data-role="admin-new-username" required />
          </label>
          <div class="role-admin__role-rows" data-role="admin-role-rows"></div>
          <button type="button" class="btn role-admin__add-role" data-role="admin-add-role" aria-label="Agregar rol">+</button>
          <button type="submit" class="btn btn--primary" data-action="roles.crear">Agregar</button>
        </form>
        <form class="stack-form" data-role="admin-assign-form">
          <h2>Asignar rol adicional</h2>
          <label>
            <span>Cuenta existente</span>
            <input type="text" name="username" list="admin-user-options" autocomplete="off"
              data-role="admin-existing-username" required />
          </label>
          <label>
            <span>Rol</span>
            <select name="role" data-role="admin-assign-role">${roleOptions()}</select>
          </label>
          <button type="submit" class="btn btn--primary" data-action="roles.editar">Asignar rol</button>
        </form>
      </div>
      <datalist id="admin-user-options" data-role="admin-user-options"></datalist>
    </section>
  `);

  const tablesHost = root.querySelector('[data-role="admin-tables"]');
  const userOptions = root.querySelector('[data-role="admin-user-options"]');
  const addForm = root.querySelector('[data-role="admin-add-form"]');
  const assignForm = root.querySelector('[data-role="admin-assign-form"]');
  const roleRows = addForm.querySelector('[data-role="admin-role-rows"]');
  const addRoleButton = addForm.querySelector('[data-role="admin-add-role"]');

  function selectedRoles() {
    return [...roleRows.querySelectorAll('[data-role="admin-new-role"]')]
      .map((select) => select.value)
      .filter(Boolean);
  }

  function updateRoleOptions() {
    const selects = [...roleRows.querySelectorAll('[data-role="admin-new-role"]')];
    const values = selects.map((select) => select.value);
    for (const [index, select] of selects.entries()) {
      for (const option of select.options) {
        option.disabled = values.some((value, other) => other !== index && value === option.value);
      }
    }
    addRoleButton.disabled = selects.length >= CANONICAL_ROLES.length;
  }

  function renderRoleRows(roles = []) {
    const values = roles.length ? roles : [CANONICAL_ROLES[0]];
    roleRows.innerHTML = values
      .map((role, index) => {
        const chosen = CANONICAL_ROLES.includes(role) ? role : CANONICAL_ROLES[0];
        return `
          <label class="role-admin__role-row">
            <span>${index === 0 ? 'Rol' : `Rol ${index + 1}`}</span>
            <span class="role-admin__role-control">
              <select data-role="admin-new-role">${roleOptions(chosen)}</select>
              ${
                index > 0
                  ? `<button type="button" class="role-admin__remove-role"
                      data-role="admin-remove-role" aria-label="Quitar Rol ${index + 1}">×</button>`
                  : ''
              }
            </span>
          </label>`;
      })
      .join('');
    updateRoleOptions();
  }

  function renderTables() {
    tablesHost.innerHTML = CANONICAL_ROLES.map((role) => {
      const rows = store.roleUsersFor(role);
      const items = rows.length
        ? rows
            .map(
              (row) => `
                <li class="role-admin__user-chip" data-username="${escapeHtml(row.username)}">
                  <span class="role-admin__user-name">${escapeHtml(row.username)}</span>
                  <button type="button" class="role-admin__remove-user" data-action="roles.editar"
                    data-remove-user="${escapeHtml(row.username)}" data-role="${role}"
                    aria-label="Quitar a ${escapeHtml(row.username)} de ${escapeHtml(roleLabel(role))}"
                    title="Quitar">×</button>
                </li>`,
            )
            .join('')
        : '<li class="role-admin__empty">Sin cuentas</li>';
      return `
        <section class="role-admin__table" data-role="admin-user-table" data-roles="${role}">
          <h2>${escapeHtml(roleLabel(role))}</h2>
          <ul class="role-admin__users" data-role="admin-user-list">${items}</ul>
        </section>
      `;
    }).join('');

    const usernames = new Set(
      CANONICAL_ROLES.flatMap((role) => store.roleUsersFor(role).map((row) => row.username)),
    );
    userOptions.innerHTML = Array.from(usernames)
      .map((username) => `<option value="${escapeHtml(username)}"></option>`)
      .join('');
  }

  addRoleButton.addEventListener('click', () => {
    if (selectedRoles().length >= CANONICAL_ROLES.length) return;
    renderRoleRows([...selectedRoles(), '']);
  });

  roleRows.addEventListener('change', updateRoleOptions);

  roleRows.addEventListener('click', (event) => {
    const button = event.target.closest('[data-role="admin-remove-role"]');
    if (!button) return;
    const roles = selectedRoles();
    const row = button.closest('.role-admin__role-row');
    const selects = [...roleRows.querySelectorAll('[data-role="admin-new-role"]')];
    const index = selects.indexOf(row?.querySelector('[data-role="admin-new-role"]'));
    if (index <= 0) return;
    roles.splice(index, 1);
    renderRoleRows(roles);
  });

  addForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const input = addForm.querySelector('[data-role="admin-new-username"]');
    const username = input.value;
    const roles = selectedRoles();
    if (!String(username).trim() || !roles.length) return;
    const created = store.createUserWithRoles(username, roles);
    if (!created.length) return;

    const labels = [...new Set(roles)].map((role) => roleLabel(role)).join(', ');
    showToast(`Usuario agregado a ${labels}: ${created[0].username}`, { tone: 'success' });
    input.value = '';
    renderRoleRows();
    renderTables();
  });

  assignForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const input = assignForm.querySelector('[data-role="admin-existing-username"]');
    const username = String(input.value).trim().toLowerCase();
    const role = assignForm.querySelector('[data-role="admin-assign-role"]').value;
    if (!username || !CANONICAL_ROLES.includes(role)) return;
    if (store.rolesForUsername(username).includes(role)) return;

    const assigned = store.assignRoleToUser(username, role);
    if (!assigned) return;
    showToast(`Rol asignado a ${username}: ${roleLabel(role)}`, { tone: 'success' });
    input.value = '';
    renderTables();
  });

  root.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-remove-user]');
    if (!button) return;
    const username = button.dataset.removeUser;
    const role = button.dataset.role;
    if (!username || !role) return;

    const confirmed = await confirmDialog({
      title: 'Quitar cuenta',
      message: `¿Quitar a "${username}" del rol ${roleLabel(role)}?`,
      confirmLabel: 'Quitar',
      danger: true,
    });
    if (!confirmed) return;

    const result = store.removeRoleUser(role, username);
    if (result?.ok) {
      showToast(`Cuenta ${username} quitada de ${roleLabel(role)}`, { tone: 'success' });
      renderTables();
      return;
    }
    const message =
      result?.reason === 'last-plant-manager'
        ? 'No se puede quitar el último plant_manager'
        : `No se pudo quitar a ${username} de ${roleLabel(role)}`;
    showToast(message, { tone: 'danger' });
  });

  renderRoleRows();
  renderTables();
  return root;
}
