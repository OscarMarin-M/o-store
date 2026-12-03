import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
// Import directo, sin el índice: así zod no entra en el paquete inicial de la tienda.
import {
  DESIGN_MAX_BYTES,
  DESIGN_TYPES,
  type DesignExtension,
  type DesignUploadDto,
} from '@o-stores/contracts/designs';
import { firstValueFrom } from 'rxjs';
import { StoreContext } from './store-context';

export interface DesignUpload {
  /** Ruta en Storage, cuando termina. */
  done: Promise<string>;
  abort(): void;
}

const MB = DESIGN_MAX_BYTES / 1024 / 1024;

/**
 * Sube un archivo del cliente (diseño o comprobante de pago) directo a Storage
 * con una URL firmada de la API, sin cuenta. Valida tipo y peso antes de
 * empezar, y avisa del progreso.
 */
@Injectable({ providedIn: 'root' })
export class DesignUploader {
  private readonly http = inject(HttpClient);
  private readonly context = inject(StoreContext);

  /** Problema del archivo antes de subirlo, dicho para la persona; null si sirve. */
  check(file: File): string | null {
    if (!extensionOf(file)) return 'Sube una imagen PNG, JPG o WEBP, o un PDF.';
    if (file.size > DESIGN_MAX_BYTES) {
      return `Pesa ${(file.size / 1024 / 1024).toFixed(1)} MB y el máximo es ${MB} MB. Expórtalo más liviano o como PDF.`;
    }
    return null;
  }

  /** `ticket`: ruta de la API (dentro de la tienda) que da la URL firmada. */
  upload(file: File, onProgress: (fraction: number) => void, ticket = 'design-upload'): DesignUpload {
    const extension = extensionOf(file) as DesignExtension;
    let xhr: XMLHttpRequest | null = null;
    let aborted = false;
    const done = (async () => {
      const signed = await firstValueFrom(
        this.http.post<DesignUploadDto>(`/api/public/stores/${this.context.id()}/${ticket}`, { extension }),
      );
      if (aborted) throw new DOMException('Cancelada', 'AbortError');
      await new Promise<void>((resolve, reject) => {
        // XMLHttpRequest y no fetch: fetch no informa del progreso de subida.
        xhr = new XMLHttpRequest();
        xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
        xhr.onload = () => (xhr && xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`Storage respondió ${xhr?.status}`)));
        xhr.onerror = () => reject(new Error('Sin conexión'));
        xhr.onabort = () => reject(new DOMException('Cancelada', 'AbortError'));
        xhr.open('PUT', signed.signedUrl);
        xhr.setRequestHeader('Content-Type', DESIGN_TYPES[extension]);
        xhr.send(file);
      });
      onProgress(1);
      return signed.path;
    })();
    return {
      done,
      abort: () => {
        aborted = true;
        xhr?.abort();
      },
    };
  }
}

/** Extensión aceptada según el tipo del archivo (o su nombre si el navegador no lo dice). */
function extensionOf(file: File): DesignExtension | null {
  const byType = (Object.entries(DESIGN_TYPES) as [DesignExtension, string][]).find(([, type]) => type === file.type)?.[0];
  if (byType) return byType === 'jpeg' ? 'jpg' : byType;
  const ext = file.name.split('.').pop()?.toLowerCase() as DesignExtension | undefined;
  return ext && ext in DESIGN_TYPES ? ext : null;
}
