export const revision = '1b467464be692aa460d439af7b65e6001dcb1a46'
export const qwenPath = '/Ruurd/Qwen3.5-9B-ONNX-WebGPU-INT4/resolve/' + revision + '/'
export function isQwenAsset(path: string) {
  return path.startsWith(qwenPath) &&
    /^(?:manifest\.json|tokenizer(?:_config)?\.json|model\.browser\.onnx|model\.onnx\.data_00[0-4])$/.test(path.slice(qwenPath.length))
}
