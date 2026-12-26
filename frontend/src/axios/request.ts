import axios, { type AxiosError, type AxiosResponse } from 'axios'
import type { ApiResult } from './types'

type ApiResponse<T> = AxiosResponse<ApiResult<T>> | AxiosError<ApiResult<T>>

const client = axios.create()

async function resolveResponse<T>(request: Promise<AxiosResponse<ApiResult<T>>>): Promise<ApiResponse<T>> {
  try {
    return await request
  } catch (error) {
    if (!axios.isAxiosError<ApiResult<T>>(error)) throw error
    return error
  }
}

export const get = <T>(url: string, params?: object) =>
  resolveResponse(client.get<ApiResult<T>>(url, { params }))

export const post = <T>(url: string, data?: object) =>
  resolveResponse(client.post<ApiResult<T>>(url, data))
