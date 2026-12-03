import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import {
  BadGatewayException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  sanitizeEmblemSvg,
  type EmblemProposalsDto,
  type EmblemRequest,
} from '@o-stores/contracts';
import { z } from 'zod';
import { TenantDbService } from '../../catalog/tenant-db.service';
import { requireModule } from '../module-data';
import { EMBLEM_SYSTEM, emblemUserMessage } from './emblem-prompt';

/** Lo que Claude devuelve (salida estructurada: siempre JSON válido con esta forma). */
const claudeOutput = z.object({
  proposals: z.array(
    z.object({
      title: z.string(),
      concept: z.string(),
      svg: z.string(),
    }),
  ),
});

const MODEL = 'claude-opus-5-5';

/** Generador de emblemas sutiles con Claude (módulo apparel). */
@Injectable()
export class EmblemsService {
  private readonly logger = new Logger(EmblemsService.name);
  private client: Anthropic | null = null;

  constructor(private readonly tenants: TenantDbService) {}

  async generate(
    storeId: string,
    req: EmblemRequest,
  ): Promise<EmblemProposalsDto> {
    const tenant = await this.tenants.forStore(storeId);
    requireModule(tenant.modules, 'apparel');

    let response;
    try {
      response = await this.anthropic().beta.messages.parse({
        model: MODEL,
        max_tokens: 16000,
        // Si el modelo rechaza el pedido, la API lo reintenta con otro modelo.
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: {
          effort: 'high',
          format: betaZodOutputFormat(claudeOutput),
        },
        system: EMBLEM_SYSTEM,
        messages: [{ role: 'user', content: emblemUserMessage(req) }],
      });
    } catch (error) {
      throw this.translate(error);
    }

    const u = response.usage;
    this.logger.log(
      `Emblemas: ${u.input_tokens} tokens de entrada, ${u.output_tokens} de salida`,
    );
    if (response.stop_reason === 'refusal') {
      throw new UnprocessableEntityException(
        'Claude no quiso dibujar este pedido. Prueba con otra idea o referencia',
      );
    }
    if (response.stop_reason === 'max_tokens' || !response.parsed_output) {
      throw new BadGatewayException(
        'La respuesta llegó incompleta. Vuelve a intentarlo',
      );
    }

    // Todo SVG se reconstruye con la lista blanca antes de salir de la API.
    const proposals = response.parsed_output.proposals.flatMap((p) => {
      const svg = sanitizeEmblemSvg(p.svg);
      return svg
        ? [
            {
              title: p.title.trim().slice(0, 80),
              concept: p.concept.trim().slice(0, 600),
              svg,
            },
          ]
        : [];
    });
    if (!proposals.length)
      throw new BadGatewayException(
        'No llegó ningún emblema válido. Vuelve a intentarlo',
      );
    return { proposals };
  }

  available(): boolean {
    return !!process.env['ANTHROPIC_API_KEY'];
  }

  private anthropic(): Anthropic {
    if (!process.env['ANTHROPIC_API_KEY']) {
      throw new ServiceUnavailableException(
        'Falta la clave de Claude: añade ANTHROPIC_API_KEY en el archivo .env de la API',
      );
    }
    this.client ??= new Anthropic();
    return this.client;
  }

  private translate(error: unknown): Error {
    if (error instanceof HttpException) return error;
    if (
      error instanceof Anthropic.AuthenticationError ||
      error instanceof Anthropic.PermissionDeniedError
    ) {
      return new ServiceUnavailableException(
        'La clave de Claude no es válida. Revisa ANTHROPIC_API_KEY en .env',
      );
    }
    if (error instanceof Anthropic.RateLimitError) {
      return new HttpException(
        'Claude está ocupado. Prueba de nuevo en un minuto',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if (error instanceof Anthropic.APIConnectionError) {
      return new ServiceUnavailableException(
        'No se pudo conectar con Claude. Revisa la conexión e inténtalo otra vez',
      );
    }
    if (error instanceof Anthropic.APIError) {
      this.logger.error(`Claude respondió ${error.status}: ${error.message}`);
      return new BadGatewayException(
        'Claude no pudo generar los emblemas. Vuelve a intentarlo',
      );
    }
    return error instanceof Error ? error : new Error(String(error));
  }
}
