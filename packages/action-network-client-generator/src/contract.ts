import type { z } from "zod";

/**
 * Internal normalized operation intermediate representation shared by the
 * tRPC (default) and Hono Zod OpenAPI readers.
 *
 * This module contains types only. There is no third plain-Zod interface mode.
 */

export type ServiceInterfaceKind = "trpc" | "openapi";

export type TrpcProcedureKind = "query" | "mutation";

export type OpenApiHttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export type TrpcOperationTransport = {
  readonly interface: "trpc";
  readonly procedure: string;
  readonly procedureType: TrpcProcedureKind;
};

export type OpenApiParameterLocations = {
  readonly path?: readonly string[];
  readonly query?: readonly string[];
  readonly header?: readonly string[];
  readonly body?: boolean;
};

export type OpenApiOperationTransport = {
  readonly interface: "openapi";
  readonly method: OpenApiHttpMethod;
  readonly path: string;
  readonly parameterLocations?: OpenApiParameterLocations;
};

export type NormalizedOperationTransport = TrpcOperationTransport | OpenApiOperationTransport;

export type NormalizedOperation = {
  readonly name: string;
  readonly actionName: string;
  readonly title: string;
  readonly description: string;
  readonly keywords: string;
  readonly mutating: boolean;
  readonly transport: NormalizedOperationTransport;
  readonly inputSchema: z.ZodType;
  readonly outputSchema?: z.ZodType;
};

export type NormalizedServiceContract = {
  readonly interface: ServiceInterfaceKind;
  readonly operations: readonly NormalizedOperation[];
};
