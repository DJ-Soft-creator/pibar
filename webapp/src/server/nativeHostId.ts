// Reserved namespace for private SSH grants; never resolve these IDs through the operator host store.
export const NATIVE_HOST_PREFIX = "native:";
export const isNativeHost = (id: string) => id.startsWith(NATIVE_HOST_PREFIX);
