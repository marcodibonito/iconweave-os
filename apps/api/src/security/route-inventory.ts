import type { INestApplicationContext } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';
import { ModulesContainer } from '@nestjs/core';

// Inventario delle rotte dell'API (puntata 81, prova T09): ricavato dai metadati dei controller Nest, non scritto a mano,
// così una rotta nuova compare da sola e la prova fallisce finché il catalogo delle aziende non la copre.

export interface ApiRoute {
  /** Metodo HTTP in maiuscolo. */
  method: string;
  /** Percorso completo sotto `/api/v1`, con i parametri `:x` (es. `/clients/:id/contacts/:contactId`). */
  path: string;
  /** Parametri del percorso, nell'ordine. */
  params: string[];
}

/** Chiave della rotta nel catalogo: `"GET /clients/:id"`. */
export const routeKey = (route: Pick<ApiRoute, 'method' | 'path'>) => `${route.method} ${route.path}`;

function joinPath(...parts: string[]): string {
  const joined = parts
    .flatMap((part) => part.split('/'))
    .filter((segment) => segment.length > 0)
    .join('/');
  return `/${joined}`;
}

const asPaths = (value: unknown): string[] => {
  if (value === undefined || value === null) return [''];
  if (Array.isArray(value)) return value.map(String);
  return [String(value)];
};

/** Tutte le rotte dei controller registrati nell'applicazione, ordinate per percorso e metodo. */
export function listApiRoutes(app: INestApplicationContext): ApiRoute[] {
  const modules = app.get(ModulesContainer);
  const seen = new Map<string, ApiRoute>();
  for (const module of modules.values()) {
    for (const wrapper of module.controllers.values()) {
      const metatype = wrapper.metatype as (new (...args: never[]) => unknown) | null | undefined;
      if (!metatype) continue;
      const bases = asPaths(Reflect.getMetadata(PATH_METADATA, metatype));
      const prototype = metatype.prototype as Record<string, unknown>;
      for (const name of Object.getOwnPropertyNames(prototype)) {
        if (name === 'constructor') continue;
        const handler = prototype[name];
        if (typeof handler !== 'function') continue;
        const method = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined;
        if (method === undefined) continue;
        const paths = asPaths(Reflect.getMetadata(PATH_METADATA, handler));
        for (const base of bases) {
          for (const sub of paths) {
            const path = joinPath(base, sub);
            const route: ApiRoute = {
              method: RequestMethod[method] ?? String(method),
              path,
              params: [...path.matchAll(/:([A-Za-z0-9_]+)/g)].map((m) => m[1] as string),
            };
            seen.set(routeKey(route), route);
          }
        }
      }
    }
  }
  return [...seen.values()].sort((a, b) => (a.path === b.path ? a.method.localeCompare(b.method) : a.path.localeCompare(b.path)));
}
