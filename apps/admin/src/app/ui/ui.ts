import { MatIcon } from '@angular/material/icon';
import { OsBadge } from './badge';
import { OsCard, OsCardAction } from './card';
import { OsColorInput } from './color-input';
import { OsEmpty } from './empty';
import { OS_FORM } from './form/field';
import { OsPager } from './list/pager';
import { OsSortHeader } from './list/sort-header';
import { OsNotice } from './notice';
import { OsStepper } from './stepper';

/**
 * Piezas genéricas del admin: formularios (os-form-section, os-field, osControl, osHint,
 * os-color-input), listas (os-pager, th[osSort]; estado con injectListState y listData),
 * cantidades (os-stepper), avisos (os-notice), etiquetas de estado (os-badge), estados vacíos (os-empty), fichas (os-card) e iconos (<mat-icon>nombre</mat-icon>, Material Symbols).
 * Se importa en el componente: imports: [OS_UI].
 */
export const OS_UI = [OS_FORM, OsColorInput, OsNotice, OsBadge, OsEmpty, OsCard, OsCardAction, OsPager, OsSortHeader, OsStepper, MatIcon] as const;

export { OS_FORM } from './form/field';
export { OsNotice } from './notice';
export { OsBadge, type BadgeTone } from './badge';
export { OsEmpty } from './empty';
export { OsCard, OsCardAction } from './card';
export { injectListState, listData, type ListState } from './list/list-state';
