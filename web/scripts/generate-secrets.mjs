#!/usr/bin/env node
import crypto from "node:crypto";

const apiJwtSecret = crypto.randomBytes(32).toString("base64url");

console.log("COMPASSAI_JWT_SECRET=" + apiJwtSecret);
console.log("");
console.log("Set the same COMPASSAI_JWT_SECRET in both Vercel and Render.");
