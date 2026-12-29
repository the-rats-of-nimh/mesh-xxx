declare module "@liamcottle/meshcore.js" {
  const mesh: {
    WebSerialConnection: { open: () => Promise<unknown> };
    WebBleConnection: { open: () => Promise<unknown> };
    Constants: Record<string, unknown>;
  };
  export default mesh;
}

declare module "@liamcottle/meshcore.js/src/connection/web_serial_connection.js" {
  const Connection: new (port: unknown) => unknown;
  export default Connection;
}

declare module "@liamcottle/meshcore.js/src/connection/web_ble_connection.js" {
  const Connection: new (device: unknown) => unknown;
  export default Connection;
}