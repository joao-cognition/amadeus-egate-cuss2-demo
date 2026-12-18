/*
 * SkyDev Device SDK for Node v1.9.3  (c) SkyDev Peripherals Ltd.  -- FICTIONAL VENDOR, DEMO ONLY --
 * Build 2019-03-11 rev F. Do not modify. Ships as a drop-in replacement.
 */
import net from 'node:net';

export var SKYDEV_OK = 0;
export var SKYDEV_E_NOTINIT = -1;
export var SKYDEV_E_COMM = -2;
export var SKYDEV_E_BUSY = -3;
export var SKYDEV_E_BADCMD = -4;
export var SKYDEV_E_JAM = -7;
export var SKYDEV_E_TIMEOUT = -9;

export var EVT_BCR_DATA = 0x11;
export var EVT_BCR_ERR = 0x12;
export var EVT_OCR_DATA = 0x21;
export var EVT_CAM_FRAME = 0x31;
export var EVT_PIR_COUNT = 0x41;
export var EVT_DOOR_STATE = 0x51;
export var EVT_LINK = 0x7f;

export var BCR_ERR_NOREAD = 0x05;
export var BCR_ERR_TIMEOUT = 0x09;

export var LED_OFF = 0x00;
export var LED_GREEN = 0x01;
export var LED_AMBER = 0x02;
export var LED_RED = 0x04;
export var LED_BLINK = 0x10;

export var DOOR_ENTRY = 1;
export var DOOR_EXIT = 2;
export var DOOR_CMD_CLOSE = 0;
export var DOOR_CMD_OPEN = 1;
export var DOOR_ST_CLOSED = 0;
export var DOOR_ST_OPENING = 1;
export var DOOR_ST_OPEN = 2;
export var DOOR_ST_CLOSING = 3;
export var DOOR_ST_JAM = 0x0f;

var g_sock = null;
var g_tag = 0;
var g_pending = {};
var g_cb = {};
var g_inbox = [];
var g_lastErr = SKYDEV_OK;
var g_rx = '';
var g_pollBusy = 0;

function _send(cmd, cb) {
  if (!g_sock) { g_lastErr = SKYDEV_E_NOTINIT; if (cb) cb(SKYDEV_E_NOTINIT, ''); return SKYDEV_E_NOTINIT; }
  g_tag = (g_tag + 1) % 10000;
  var t = String(g_tag);
  g_pending[t] = cb || function () {};
  g_sock.write(t + ' ' + cmd + '\n');
  return SKYDEV_OK;
}

function _rx(chunk) {
  g_rx += chunk;
  var i;
  while ((i = g_rx.indexOf('\n')) >= 0) {
    var line = g_rx.substring(0, i).replace(/\r$/, '');
    g_rx = g_rx.substring(i + 1);
    var parts = line.split(' ');
    var t = parts[0];
    var rc = parseInt(parts[2], 10);
    var cb = g_pending[t];
    delete g_pending[t];
    if (rc !== 0) g_lastErr = rc;
    if (cb) cb(rc, parts.slice(3).join(' '));
  }
}

/** Opens the link to the SkyDev agent ("host:port"). cb(rc, banner) */
export function SkyDev_Init(agent, appId, cb) {
  var hp = String(agent || '127.0.0.1:7701').split(':');
  if (g_sock) { try { g_sock.destroy(); } catch (e) {} }
  g_pending = {}; g_inbox = []; g_rx = '';
  var s = net.createConnection({ host: hp[0], port: parseInt(hp[1] || '7701', 10) });
  s.setEncoding('latin1');
  s.on('data', _rx);
  s.on('error', function () { g_lastErr = SKYDEV_E_COMM; g_inbox.push([EVT_LINK, 0, '00']); });
  s.on('close', function () { g_sock = null; g_inbox.push([EVT_LINK, 0, '00']); });
  s.on('connect', function () {
    g_sock = s;
    _send('HELLO SKYDEV/1 ' + (appId || 'APP'), function (rc, banner) { if (cb) cb(rc, banner); });
  });
  return SKYDEV_OK;
}

/** One callback per event code; registering again replaces it. fn(dev, payloadHex) */
export function SkyDev_RegisterCallback(evt, fn) {
  g_cb[evt] = fn;
  return SKYDEV_OK;
}

/** Must be called periodically. Dispatches queued callbacks. */
export function SkyDev_Poll() {
  if (!g_sock) {
    while (g_inbox.length) { var l = g_inbox.shift(); if (g_cb[l[0]]) g_cb[l[0]](l[1], l[2]); }
    return SKYDEV_E_NOTINIT;
  }
  if (g_pollBusy) return SKYDEV_E_BUSY;
  g_pollBusy = 1;
  _send('POLL', function (rc, data) {
    g_pollBusy = 0;
    if (rc !== 0) return;
    var m = /^EVQ (\d+) ?(.*)$/.exec(data);
    if (!m || m[1] === '0') return;
    var evs = m[2].split(';');
    for (var k = 0; k < evs.length; k++) {
      var f = evs[k].split(',');
      g_inbox.push([parseInt(f[0], 16), parseInt(f[1], 16), f[2] || '']);
    }
  });
  while (g_inbox.length) {
    var e = g_inbox.shift();
    var fn = g_cb[e[0]];
    if (fn) { try { fn(e[1], e[2]); } catch (x) { g_lastErr = SKYDEV_E_BADCMD; } }
  }
  return SKYDEV_OK;
}

export function SkyDev_BcrEnable(on) { return _send('BCR ' + (on ? 'ON' : 'OFF')); }
export function SkyDev_OcrEnable(on) { return _send('OCR ' + (on ? 'ON' : 'OFF')); }
export function SkyDev_CamEnable(on) { return _send('CAM ' + (on ? 'ON' : 'OFF')); }
export function SkyDev_PirEnable(on) { return _send('PIR ' + (on ? 'ON' : 'OFF')); }
export function SkyDev_SetLed(mask) { return _send('LED ' + (mask & 0xff).toString(16)); }

/** cb(rc) arrives when the door finished moving. */
export function SkyDev_DoorCmd(door, cmd, cb) {
  return _send('DOOR ' + door + ' ' + (cmd === DOOR_CMD_OPEN ? 'OPEN' : 'CLOSE'), function (rc) { if (cb) cb(rc); });
}

/** Strips STX/ETX framing and decodes Latin-1 hex. */
export function SkyDev_BcrStrip(hex) {
  var s = Buffer.from(hex, 'hex').toString('latin1');
  if (s.charCodeAt(0) === 0x02) s = s.substring(1);
  if (s.charCodeAt(s.length - 1) === 0x03) s = s.substring(0, s.length - 1);
  return s;
}

export function SkyDev_HexToStr(hex) {
  return Buffer.from(hex, 'hex').toString('latin1');
}

export function SkyDev_GetLastError() { return g_lastErr; }

export function SkyDev_Shutdown() {
  if (g_sock) { try { g_sock.end(); } catch (e) {} }
  g_sock = null;
  return SKYDEV_OK;
}
