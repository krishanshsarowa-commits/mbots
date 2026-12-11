import { create } from 'zustand';
import {
  createRole as apiCreateRole,
  deleteRole as apiDeleteRole,
  listRoles as apiListRoles,
  resetRole as apiResetRole,
  updateRole as apiUpdateRole,
  type CreateRoleInput,
  type Role,
  type UpdateRoleInput,
} from '../lib/api';

export interface RolesState {
  roles: Role[];
  loaded: boolean;
  loadRoles: () => Promise<Role[]>;
  createRole: (input: CreateRoleInput) => Promise<Role>;
  updateRole: (input: UpdateRoleInput) => Promise<Role>;
  resetRole: (id: string) => Promise<Role>;
  deleteRole: (id: string) => Promise<void>;
  reset: () => void;
}

export const useRolesStore = create<RolesState>((set) => ({
  roles: [],
  loaded: false,

  loadRoles: async () => {
    const roles = await apiListRoles();
    set({ roles, loaded: true });
    return roles;
  },

  createRole: async (input) => {
    const created = await apiCreateRole(input);
    set((state) => ({
      roles: [...state.roles, created].sort(
        (a, b) => a.sort - b.sort || a.createdAt - b.createdAt,
      ),
    }));
    return created;
  },

  updateRole: async (input) => {
    const updated = await apiUpdateRole(input);
    set((state) => ({
      roles: state.roles.map((role) => (role.id === updated.id ? updated : role)),
    }));
    return updated;
  },

  resetRole: async (id) => {
    const restored = await apiResetRole(id);
    set((state) => ({
      roles: state.roles.map((role) => (role.id === restored.id ? restored : role)),
    }));
    return restored;
  },

  deleteRole: async (id) => {
    await apiDeleteRole(id);
    set((state) => ({
      roles: state.roles.filter((role) => role.id !== id),
    }));
  },

  reset: () => {
    set({ roles: [], loaded: false });
  },
}));
