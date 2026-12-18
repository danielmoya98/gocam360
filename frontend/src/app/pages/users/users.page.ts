import { AvatarComponent } from '../../shared/ui/avatar/avatar.component';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../entities/session/auth.service';
import { RoleLabelPipe } from '../../shared/pipes/role-label.pipe';
import { Component, computed, inject, signal, OnInit } from '@angular/core';
import { DatePipe } from '@angular/common';
import { form, FormField, submit, required, email, minLength } from '@angular/forms/signals';
import { UserRole } from '../../shared/models/user.model';
import { HlmInputDirective } from '../../shared/ui/input/hlm-input.directive';
import { DrawerComponent } from '../../shared/ui/drawer/drawer.component';
import { ConfirmDialogComponent } from '../../shared/ui/confirm-dialog/confirm-dialog.component';
import { PageHeaderComponent } from '../../shared/ui/page-header/page-header.component';
import { KpiCardComponent } from '../../shared/ui/kpi-card/kpi-card.component';
import { DataTableComponent } from '../../shared/ui/data-table/data-table.component';
import { SearchInputComponent } from '../../shared/ui/search-input/search-input.component';
import { ViewSwitcherComponent } from '../../shared/ui/view-switcher/view-switcher.component';
import { TablePaginationComponent } from '../../shared/ui/table-pagination/table-pagination.component';
import { ErrorBoundaryComponent } from '../../shared/ui/error-boundary/error-boundary.component';
import { ToastService } from '../../shared/services/toast.service';
import { IconComponent } from '../../shared/ui/icon/icon.component';
import { UsersService, AdminUserResponseDto, CreateAdminDto, UpdateAdminDto } from './services/users.service';
import { PreferencesService } from '../../shared/services/preferences.service';

import { ClickOutsideDirective } from '../../shared/directives/click-outside.directive';
import { loadPhases } from '../../shared/utils/load-phases';

@Component({
  selector: 'app-users-page',
  standalone: true,
  imports: [
    AvatarComponent,
    RoleLabelPipe,
    FormField,
    HlmInputDirective,
    DrawerComponent,
    ConfirmDialogComponent,
    PageHeaderComponent,
    KpiCardComponent,
    SearchInputComponent,
    ViewSwitcherComponent,
    TablePaginationComponent,
    ErrorBoundaryComponent,
    IconComponent,
    ClickOutsideDirective,
    DatePipe,
    RouterLink
  ],
  templateUrl: './users.page.html',
  styleUrl: './users.page.css',
})
export class UsersPage implements OnInit {
  private readonly _usersService = inject(UsersService);
  private readonly _auth = inject(AuthService);

  /** Tu propia cuenta se edita en Mi perfil; aquí no se selecciona ni se borra. */
  protected isMe(admin: AdminUserResponseDto): boolean {
    return admin.id === this._auth.currentUser()?.id;
  }
  private readonly _toastService = inject(ToastService);
  private readonly _preferencesService = inject(PreferencesService);
  private readonly initialPref = this._preferencesService.getPageFilter('users');

  protected readonly isLoading = signal(true);
  protected readonly phase = loadPhases(this.isLoading);
  protected readonly hasError = signal(false);
  protected readonly viewMode = signal<'table' | 'cards'>(this.initialPref.viewMode ?? 'table');
  protected readonly showStatusDropdown = signal(false);
  protected readonly showRoleDropdown = signal(false);
  protected readonly activeRowMenuId = signal<string | null>(null);

  protected readonly adminsList = signal<AdminUserResponseDto[]>([]);

  protected readonly searchQuery = signal(this.initialPref.searchQuery ?? '');
  protected readonly selectedRoleFilter = signal<string>(this.initialPref.statusFilter ?? 'ALL');
  protected readonly selectedStatusFilter = signal<string>('ALL');

  protected readonly selectedAdminIds = signal<string[]>([]);
  protected readonly currentPage = signal(1);
  protected readonly pageSize = signal(10);

  protected readonly isFormDrawerOpen = signal(false);
  protected readonly drawerMode = signal<'create' | 'edit' | 'view'>('create');
  protected readonly selectedAdmin = signal<AdminUserResponseDto | null>(null);

  protected readonly isSingleDeleteConfirmOpen = signal(false);
  protected readonly isBulkDeleteConfirmOpen = signal(false);

  protected readonly adminModel = signal({
    fullName: '',
    email: '',
    password: '',
    role: 'ADMIN' as UserRole,
    status: true,
  });

  protected readonly adminForm = form(this.adminModel, (s) => {
    required(s.fullName, { message: 'El nombre completo es obligatorio' });
    required(s.email, { message: 'El correo electrónico es obligatorio' });
    email(s.email, { message: 'Ingresa un correo electrónico válido' });
    // Nota: Si deseas validar minLength en la señal cuando el campo no está vacío:
    minLength(s.password, 8, { message: 'La contraseña debe tener al menos 8 caracteres' });
  });

  ngOnInit(): void {
    this.loadAdmins();
  }

  loadAdmins(notify = false): void {
    this.hasError.set(false);
    if (this._usersService.users() && !notify) {
      this.adminsList.set(this._usersService.users()!);
      this.isLoading.set(false);
    } else {
      this.isLoading.set(true);
    }

    this._usersService.findAll(notify).subscribe({
      next: (data) => {
        this.adminsList.set(data);
        this.isLoading.set(false);
        this.hasError.set(false);
        if (notify) {
          this._toastService.info('Lista actualizada', 'Las cuentas están al día.');
        }
      },
      error: () => {
        this.isLoading.set(false);
        this.hasError.set(true);
        if (notify) {
          this._toastService.error('No se pudo actualizar', 'No se pudieron leer las cuentas.');
        }
      },
    });
  }

  // Métricas calculadas para las 4 KPI Cards
  protected readonly totalAdminsCount = computed(() => this.adminsList().length);
  protected readonly activeAdminsCount = computed(() => this.adminsList().filter((a) => a.status).length);
  protected readonly inactiveAdminsCount = computed(() => this.adminsList().filter((a) => !a.status).length);
  protected readonly superAdminsCount = computed(() => this.adminsList().filter((a) => a.role === 'SUPER_ADMIN' || a.role === 'SUPERADMIN').length);

  protected readonly filteredAdmins = computed(() => {
    let list = this.adminsList();
    const query = this.searchQuery().toLowerCase().trim();
    const status = this.selectedStatusFilter();
    const role = this.selectedRoleFilter();

    if (query) {
      list = list.filter(
        (u) =>
          u.fullName.toLowerCase().includes(query) ||
          u.email.toLowerCase().includes(query)
      );
    }

    if (status === 'ACTIVE') {
      list = list.filter((u) => u.status === true);
    } else if (status === 'INACTIVE') {
      list = list.filter((u) => u.status === false);
    }

    if (role !== 'ALL') {
      list = list.filter((u) => u.role === role || (role === 'SUPER_ADMIN' && u.role === 'SUPERADMIN'));
    }

    return list;
  });

  protected readonly paginatedAdmins = computed(() => {
    const start = (this.currentPage() - 1) * this.pageSize();
    return this.filteredAdmins().slice(start, start + this.pageSize());
  });

  protected readonly totalPages = computed(() =>
    Math.max(1, Math.ceil(this.filteredAdmins().length / this.pageSize()))
  );

  protected readonly isAllSelected = computed(() => {
    const p = this.paginatedAdmins().filter((u) => !this.isMe(u));
    if (!p.length) return false;
    return p.every((u) => this.selectedAdminIds().includes(u.id));
  });

  onSearchInput(event: Event | string): void {
    const value = typeof event === 'string' ? event : ((event?.target as HTMLInputElement)?.value ?? '');
    this.searchQuery.set(value);
    this.currentPage.set(1);
    this._preferencesService.savePageFilter('users', { searchQuery: value });
  }

  clearFilters(): void {
    this.searchQuery.set('');
    this.selectedStatusFilter.set('ALL');
    this.selectedRoleFilter.set('ALL');
    this.currentPage.set(1);
    this.showStatusDropdown.set(false);
    this.showRoleDropdown.set(false);
    this.activeRowMenuId.set(null);
    this._preferencesService.savePageFilter('users', { searchQuery: '', statusFilter: 'ALL' });
  }

  closeStatusDropdown(): void {
    this.showStatusDropdown.set(false);
  }

  closeRoleDropdown(): void {
    this.showRoleDropdown.set(false);
  }

  closeRowMenu(): void {
    this.activeRowMenuId.set(null);
  }

  setStatusFilter(status: string): void {
    this.selectedStatusFilter.set(status);
    this.showStatusDropdown.set(false);
    this.currentPage.set(1);
    this._preferencesService.savePageFilter('users', { statusFilter: status });
  }

  setRoleFilter(role: string): void {
    this.selectedRoleFilter.set(role);
    this.showRoleDropdown.set(false);
    this.currentPage.set(1);
    this._preferencesService.savePageFilter('users', { statusFilter: role });
  }

  onPageSizeChange(event: Event): void {
    const select = event.target as HTMLSelectElement;
    this.pageSize.set(Number(select.value));
    this.currentPage.set(1);
  }

  toggleStatusDropdown(event?: Event): void {
    event?.stopPropagation();
    this.showStatusDropdown.update((v) => !v);
    this.showRoleDropdown.set(false);
  }

  toggleRoleDropdown(event?: Event): void {
    event?.stopPropagation();
    this.showRoleDropdown.update((v) => !v);
    this.showStatusDropdown.set(false);
  }

  toggleRowActions(admin: AdminUserResponseDto, event?: Event): void {
    event?.stopPropagation();
    this.activeRowMenuId.update((id) => (id === admin.id ? null : admin.id));
  }

  toggleSelectAll(): void {
    const currentPaginatedIds = this.paginatedAdmins().filter((u) => !this.isMe(u)).map((u) => u.id);
    if (this.isAllSelected()) {
      this.selectedAdminIds.update((ids) => ids.filter((id) => !currentPaginatedIds.includes(id)));
    } else {
      this.selectedAdminIds.update((ids) => Array.from(new Set([...ids, ...currentPaginatedIds])));
    }
  }

  toggleSelectAdmin(id: string): void {
    this.selectedAdminIds.update((ids) =>
      ids.includes(id) ? ids.filter((i) => i !== id) : [...ids, id]
    );
  }

  toggleFormStatus(event: Event): void {
    const check = event.target as HTMLInputElement;
    this.adminModel.update((m) => ({ ...m, status: check.checked }));
  }

  onFullNameInput(event: Event): void {
    const input = event.target as HTMLInputElement;
    const nameVal = input.value;

    if (this.drawerMode() === 'create') {
      const generatedEmail = this.slugifyName(nameVal);
      this.adminModel.update((m) => ({
        ...m,
        fullName: nameVal,
        email: generatedEmail,
      }));
    } else {
      this.adminModel.update((m) => ({ ...m, fullName: nameVal }));
    }
  }

  private slugifyName(name: string): string {
    if (!name.trim()) return '';
    const clean = name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '') // Elimina acentos y tildes
      .replace(/[^a-z0-9\s.]/g, '') // Quita caracteres especiales
      .trim()
      .replace(/\s+/g, '.'); // Reemplaza espacios por puntos
    return `${clean}@gocam.com`;
  }

  openCreateDrawer(): void {
    this.adminModel.set({
      fullName: '',
      email: '',
      password: '',
      role: 'ADMIN',
      status: true,
    });
    this.drawerMode.set('create');
    this.isFormDrawerOpen.set(true);
  }

  openViewDrawer(admin: AdminUserResponseDto): void {
    this.selectedAdmin.set(admin);
    this.activeRowMenuId.set(null);
    this.drawerMode.set('view');
    this.isFormDrawerOpen.set(true);
  }

  openEditDrawer(admin: AdminUserResponseDto): void {
    this.selectedAdmin.set(admin);
    this.activeRowMenuId.set(null);
    this.adminModel.set({
      fullName: admin.fullName,
      email: admin.email,
      password: '',
      role: admin.role,
      status: admin.status,
    });
    this.drawerMode.set('edit');
    this.isFormDrawerOpen.set(true);
  }

  onFormSubmit(): void {
    submit(this.adminForm, async () => {
      const formVal = this.adminModel();

      if (this.drawerMode() === 'create') {
        // Sin contraseña por defecto: una clave fija y conocida dejaría la cuenta abierta.
        const finalPassword = formVal.password?.trim() ?? '';
        if (finalPassword.length < 8) {
          this._toastService.error('Falta la contraseña', 'Escribe una contraseña de al menos 8 caracteres para la cuenta nueva.');
          return;
        }

        const payload: CreateAdminDto = {
          fullName: formVal.fullName,
          email: formVal.email,
          password: finalPassword,
          role: formVal.role,
          status: formVal.status,
        };

        this._usersService.create(payload).subscribe({
          next: (newAdmin) => {
            this.adminsList.update((list) => [newAdmin, ...list]);
            this._toastService.success('Cuenta creada', `${newAdmin.fullName} ya puede entrar.`);
            this.isFormDrawerOpen.set(false);
          },
          error: (err) => {
            const errorMsg = err?.message || err?.error?.message || 'No se pudo crear la cuenta';
            this._toastService.error('Error al crear', errorMsg);
          },
        });

      } else if (this.drawerMode() === 'edit' && this.selectedAdmin()) {
        const targetId = this.selectedAdmin()!.id;
        const payload: UpdateAdminDto = {
          fullName: formVal.fullName,
          email: formVal.email,
          role: formVal.role,
          status: formVal.status,
        };

        // Exigir mínimo 8 caracteres si se desea actualizar la clave
        if (formVal.password && formVal.password.trim().length >= 8) {
          payload.password = formVal.password.trim();
        }

        this._usersService.update(targetId, payload).subscribe({
          next: (updatedAdmin) => {
            this.adminsList.update((list) =>
              list.map((u) => (u.id === targetId ? updatedAdmin : u))
            );
            this._toastService.info('Cuenta actualizada', 'Los cambios se guardaron.');
            this.isFormDrawerOpen.set(false);
          },
          error: (err) => {
            const errorMsg = err?.message || err?.error?.message || 'No se pudo actualizar la cuenta';
            this._toastService.error('Error al actualizar', errorMsg);
          },
        });
      }
    });
  }

  protected readonly recovery = signal<{ link: string; email: string; fullName: string; expiresInMinutes: number } | null>(null);

  async generateRecoveryLink(admin: AdminUserResponseDto): Promise<void> {
    this.activeRowMenuId.set(null);
    try {
      this.recovery.set(await this._usersService.recoveryLink(admin.id));
    } catch (e) {
      this._toastService.error('No se pudo generar el enlace', (e as Error).message);
    }
  }

  protected recoveryWhatsapp(r: { link: string; fullName: string }): string {
    const text = `Hola ${r.fullName}, entra a este enlace para elegir tu nueva contraseña del panel (vence en 1 hora): ${r.link}`;
    return `https://wa.me/?text=${encodeURIComponent(text)}`;
  }

  async copyRecoveryLink(link: string): Promise<void> {
    await navigator.clipboard.writeText(link);
    this._toastService.success('Enlace copiado', 'Pégalo en un chat privado con la persona.');
  }

  /** Textos del diálogo de borrado según el rol de la cuenta elegida. */
  protected readonly deleteDialog = computed(() => {
    const a = this.selectedAdmin();
    const owner = a?.role === 'SUPER_ADMIN' || a?.role === 'SUPERADMIN';
    const who = owner ? 'dueño' : 'operador';
    return {
      title: `¿Eliminar al ${who} ${a?.fullName ?? ''}?`,
      message:
        'Se borra su acceso de forma definitiva. Sus eventos terminados, fotos, impresiones y la auditoría se conservan. ' +
        (owner ? '' : 'Si tiene eventos en borrador o activos no se puede eliminar: primero asígnalos a otra persona. ') +
        'Si solo quieres que deje de entrar, desactiva la cuenta desde "Editar cuenta": se puede revertir.',
      confirm: `Eliminar ${who}`,
    };
  });

  confirmSingleDelete(admin: AdminUserResponseDto): void {
    this.selectedAdmin.set(admin);
    this.activeRowMenuId.set(null);
    this.isSingleDeleteConfirmOpen.set(true);
  }

  executeSingleDelete(): void {
    if (this.selectedAdmin()) {
      const id = this.selectedAdmin()!.id;
      this._usersService.remove(id).subscribe({
        next: () => {
          this.adminsList.update((list) => list.filter((u) => u.id !== id));
          this.selectedAdminIds.update((ids) => ids.filter((i) => i !== id));
          this._toastService.success('Cuenta eliminada', 'Su historial queda en eventos, impresiones y auditoría.');
        },
        error: (err) => {
          this._toastService.error('No se pudo eliminar', err?.message || 'Inténtalo de nuevo.');
        },
      });
    }
  }

  openBulkDeleteDialog(): void {
    if (this.selectedAdminIds().length > 0) {
      this.isBulkDeleteConfirmOpen.set(true);
    }
  }

  executeBulkDelete(): void {
    const ids = this.selectedAdminIds();
    if (!ids.length) return;

    this._usersService.bulkRemove(ids).subscribe({
      next: (res) => {
        this.adminsList.update((list) => list.filter((u) => !res.deleted.includes(u.id)));
        this.selectedAdminIds.set(res.failed.map((f) => f.id));
        if (res.deleted.length) this._toastService.success('Cuentas eliminadas', `Se eliminaron ${res.deleted.length}.`);
        for (const f of res.failed) this._toastService.error('No se pudo eliminar', f.message);
      },
      error: (err) => {
        const errorMsg = err?.message || 'No se pudo realizar la eliminación masiva.';
        this._toastService.error('Error', errorMsg);
      },
    });
  }
}
