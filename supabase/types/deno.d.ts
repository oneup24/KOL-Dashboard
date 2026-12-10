/**
 * Minimal ambient declarations for the Deno runtime API used by the Edge
 * Functions in this repository.
 *
 * The functions run on the Supabase Edge Runtime, which is Deno. Deno is
 * not installed on the development machine, so these declarations stand in
 * for the real deno library. They are deliberately small: only the surface
 * the functions actually use is declared.
 *
 * The web APIs the functions rely on (fetch, Request, Response, Headers,
 * URL, crypto) come from the standard library settings in
 * tsconfig.functions.json, which is the same surface Deno exposes.
 */

declare namespace Deno {
  /** The environment variables configured for the function. */
  export interface Env {
    get(key: string): string | undefined;
  }

  export const env: Env;

  /** The handle returned by Deno.serve. */
  export interface HttpServer {
    /** Resolves once the server has stopped serving. */
    readonly finished: Promise<void>;
    /** Stops the server and waits for the in-flight requests to settle. */
    shutdown(): Promise<void>;
  }

  export interface ServeOptions {
    port?: number;
    hostname?: string;
    signal?: AbortSignal;
  }

  /** Starts an HTTP server that serves every request with the handler. */
  export function serve(
    handler: (request: Request) => Response | Promise<Response>,
    options?: ServeOptions,
  ): HttpServer;
}
