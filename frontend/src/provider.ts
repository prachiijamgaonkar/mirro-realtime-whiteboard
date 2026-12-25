import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';

export type Status = 'connecting' | 'online' | 'offline';

/**
 * Websocket provider speaking the y-protocols sync + awareness protocol.
 * Offline behaviour: the Y.Doc keeps accepting local edits while disconnected;
 * on reconnect the step1/step2 handshake exchanges exactly the missing updates in
 * both directions, so offline edits merge with whatever happened meanwhile.
 */
export class Provider {
  ws: WebSocket | null = null;
  status: Status = 'connecting';
  synced = false;
  onStatus: (s: Status) => void = () => {};
  onSynced: () => void = () => {};
  private retry = 0;
  private closed = false;
  private timer: any;

  constructor(private url: () => string, readonly doc: Y.Doc, readonly awareness: awarenessProtocol.Awareness, private initial?: () => Promise<ArrayBuffer>) {
    doc.on('update', this.onDoc);
    awareness.on('update', this.onAwareness);
    window.addEventListener('online', this.connect);
    void this.start();
  }

  /** Fetch the compressed board state first (fast path), then open the websocket to sync the rest. */
  private async start() {
    if (this.initial) {
      try {
        const state = await this.initial();
        if (this.closed) return;
        Y.applyUpdate(this.doc, new Uint8Array(state), this); // origin = provider: not echoed, not undoable
        this.onSynced();
      } catch { /* fall back to loading everything over the websocket */ }
    }
    this.connect();
  }

  private setStatus(s: Status) { this.status = s; this.onStatus(s); }

  private send(e: encoding.Encoder) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(encoding.toUint8Array(e));
  }

  private onDoc = (update: Uint8Array, origin: unknown) => {
    if (origin === this) return;
    const e = encoding.createEncoder();
    encoding.writeVarUint(e, 0);
    syncProtocol.writeUpdate(e, update);
    this.send(e);
  };

  private onAwareness = ({ added, updated, removed }: any, origin: unknown) => {
    if (origin === this) return;
    const e = encoding.createEncoder();
    encoding.writeVarUint(e, 1);
    encoding.writeVarUint8Array(e, awarenessProtocol.encodeAwarenessUpdate(this.awareness, [...added, ...updated, ...removed]));
    this.send(e);
  };

  connect = () => {
    if (this.closed || (this.ws && this.ws.readyState <= 1)) return;
    clearTimeout(this.timer);
    this.setStatus('connecting');
    const ws = new WebSocket(this.url());
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      this.setStatus('online');
      const e = encoding.createEncoder();
      encoding.writeVarUint(e, 0);
      syncProtocol.writeSyncStep1(e, this.doc);
      this.send(e);
      if (this.awareness.getLocalState() !== null) {
        const a = encoding.createEncoder();
        encoding.writeVarUint(a, 1);
        encoding.writeVarUint8Array(a, awarenessProtocol.encodeAwarenessUpdate(this.awareness, [this.doc.clientID]));
        this.send(a);
      }
    };
    ws.onmessage = (ev) => {
      const dec = decoding.createDecoder(new Uint8Array(ev.data as ArrayBuffer));
      const type = decoding.readVarUint(dec);
      if (type === 0) {
        const reply = encoding.createEncoder();
        encoding.writeVarUint(reply, 0);
        const sub = syncProtocol.readSyncMessage(dec, reply, this.doc, this);
        if (sub === 1) { this.synced = true; this.onSynced(); } // got server step2
        if (encoding.length(reply) > 1) this.send(reply);
      } else if (type === 1) {
        awarenessProtocol.applyAwarenessUpdate(this.awareness, decoding.readVarUint8Array(dec), this);
      } else if (type === 4) {
        location.reload(); // access changed: the server sends this just before closing
      }
    };
    ws.onclose = (ev) => {
      // the server says our role changed: reload so the whole UI reflects the new permissions
      if (ev.code === 4003) { location.reload(); return; }
      this.synced = false;
      // drop remote cursors; keep our own state
      awarenessProtocol.removeAwarenessStates(this.awareness, [...this.awareness.getStates().keys()].filter((c) => c !== this.doc.clientID), this);
      this.ws = null;
      if (this.closed) return;
      this.setStatus('offline');
      this.timer = setTimeout(this.connect, Math.min(8000, 500 * 2 ** this.retry++));
    };
    ws.onerror = () => ws.close();
  };

  /** Test/debug helper: simulate a network drop. */
  dropForTest() { this.ws?.close(); }

  destroy() {
    this.closed = true;
    clearTimeout(this.timer);
    window.removeEventListener('online', this.connect);
    this.doc.off('update', this.onDoc);
    this.awareness.off('update', this.onAwareness);
    awarenessProtocol.removeAwarenessStates(this.awareness, [this.doc.clientID], 'destroy');
    this.ws?.close();
  }
}
