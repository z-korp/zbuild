// Party lobby connection (protocol: shared/party.js): one WebSocket to the relay's /party.

const RECONNECT_MS = 2000;

export class PartyClient {
  /**
   * @param {string} url ws(s)://relay/party
   * @param {{ onParty: (view: object) => void, onError: (reason: string) => void, onStatus: (online: boolean) => void }} events
   */
  constructor(url, events) {
    this.url = url;
    this.events = events;
    this.queue = [];
    this.closed = false;
    this._reconnectTimer = null;
    this.connect();
  }

  connect() {
    if (this.closed) return;
    const ws = new WebSocket(this.url);
    this.ws = ws;
    ws.onopen = () => {
      this.events.onStatus(true);
      for (const msg of this.queue.splice(0)) ws.send(JSON.stringify(msg));
    };
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (msg.t === 'party') this.events.onParty(msg);
      else if (msg.t === 'partyError') this.events.onError(msg.reason);
    };
    ws.onclose = () => {
      if (this.closed) return;
      this.events.onStatus(false);
      this._reconnectTimer = setTimeout(() => this.connect(), RECONNECT_MS);
    };
  }

  send(op, fields = {}) {
    const msg = { t: 'party', op, ...fields };
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
    else this.queue.push(msg);
  }

  /** Leave the lobby for the game: the relay drops us from the member list. */
  close() {
    this.closed = true;
    clearTimeout(this._reconnectTimer);
    this._reconnectTimer = null;
    this.ws?.close();
  }
}
