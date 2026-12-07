import type { Quat, Vec3 } from '../core/contracts/index.js';
import type { MutableQuat, MutableVec3 } from './types.js';

export function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function vec3LengthSq(x: number, y: number, z: number): number {
  return x * x + y * y + z * z;
}

export function vec3Length(x: number, y: number, z: number): number {
  return Math.hypot(x, y, z);
}

export function normalizeVec3(v: Vec3, out: MutableVec3): void {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len > 1e-8) {
    const inv = 1 / len;
    out.x = v.x * inv;
    out.y = v.y * inv;
    out.z = v.z * inv;
  } else {
    out.x = 0;
    out.y = 0;
    out.z = 1;
  }
}

export function rotateVec3ByQuat(v: Vec3, q: Quat, out: MutableVec3): void {
  const vx = v.x;
  const vy = v.y;
  const vz = v.z;
  const qx = q.x;
  const qy = q.y;
  const qz = q.z;
  const qw = q.w;

  const ix = qw * vx + qy * vz - qz * vy;
  const iy = qw * vy + qz * vx - qx * vz;
  const iz = qw * vz + qx * vy - qy * vx;
  const iw = -qx * vx - qy * vy - qz * vz;

  out.x = ix * qw + iw * -qx + iy * -qz - iz * -qy;
  out.y = iy * qw + iw * -qy + iz * -qx - ix * -qz;
  out.z = iz * qw + iw * -qz + ix * -qy - iy * -qx;
}

export function rotateVec3ByInvQuat(v: Vec3, q: Quat, out: MutableVec3): void {
  const vx = v.x;
  const vy = v.y;
  const vz = v.z;
  const qx = -q.x;
  const qy = -q.y;
  const qz = -q.z;
  const qw = q.w;

  const ix = qw * vx + qy * vz - qz * vy;
  const iy = qw * vy + qz * vx - qx * vz;
  const iz = qw * vz + qx * vy - qy * vx;
  const iw = -qx * vx - qy * vy - qz * vz;

  out.x = ix * qw + iw * -qx + iy * -qz - iz * -qy;
  out.y = iy * qw + iw * -qy + iz * -qx - ix * -qz;
  out.z = iz * qw + iw * -qz + ix * -qy - iy * -qx;
}

export function multiplyQuats(a: Quat, b: Quat, out: MutableQuat): void {
  const ax = a.x;
  const ay = a.y;
  const az = a.z;
  const aw = a.w;
  const bx = b.x;
  const by = b.y;
  const bz = b.z;
  const bw = b.w;

  out.x = aw * bx + ax * bw + ay * bz - az * by;
  out.y = aw * by - ax * bz + ay * bw + az * bx;
  out.z = aw * bz + ax * by - ay * bx + az * bw;
  out.w = aw * bw - ax * bx - ay * by - az * bz;
}

export function quatFromAxisAngle(ax: number, ay: number, az: number, angleRad: number, out: MutableQuat): void {
  const half = angleRad * 0.5;
  const s = Math.sin(half);
  out.x = ax * s;
  out.y = ay * s;
  out.z = az * s;
  out.w = Math.cos(half);
}

export function quatFromYaw(yawRad: number, out: MutableQuat): void {
  const half = yawRad * 0.5;
  out.x = 0;
  out.y = Math.sin(half);
  out.z = 0;
  out.w = Math.cos(half);
}

export function normalizeQuat(q: MutableQuat): void {
  const len = Math.hypot(q.x, q.y, q.z, q.w);
  if (len > 1e-8) {
    const inv = 1 / len;
    q.x *= inv;
    q.y *= inv;
    q.z *= inv;
    q.w *= inv;
  } else {
    q.x = 0;
    q.y = 0;
    q.z = 0;
    q.w = 1;
  }
}

export function extractYawFromQuat(q: Quat): number {
  const sinyCosp = 2 * (q.w * q.y + q.z * q.x);
  const cosyCosp = 1 - 2 * (q.y * q.y + q.x * q.x);
  return Math.atan2(sinyCosp, cosyCosp);
}
