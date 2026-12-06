export interface RpcRequest<
  TParams = unknown,
  TMethod extends string = string,
> {
  method: TMethod;
  params: TParams;
}

export interface RpcError {
  code: string;
  message: string;
}

export interface RpcOk<TResult = unknown> {
  ok: true;
  result: TResult;
}

export interface RpcErr {
  ok: false;
  error: RpcError;
}

export type RpcResponse<TResult = unknown> = RpcOk<TResult> | RpcErr;
