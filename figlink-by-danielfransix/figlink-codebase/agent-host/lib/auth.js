"use strict";
const crypto = require("crypto");

const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i;

function originAllowed(origin) {
  if (origin === undefined || origin === "" || origin === "null") return true;
  return LOCAL_ORIGIN.test(origin);
}

function tokenMatches(given, expected) {
  if (typeof given !== "string" || typeof expected !== "string") return false;
  const a = crypto.createHash("sha256").update(given).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

const MAX_BAD_HELLOS = 3;
module.exports = { originAllowed, tokenMatches, MAX_BAD_HELLOS };
