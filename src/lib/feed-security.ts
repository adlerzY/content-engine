import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

export type PublicFeedAddress = { address: string; family: number };

function isPrivateIpv4(address: string): boolean {
  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true;
  const [a, b, c] = parts;
  return (
    a === 0 || a === 10 || a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 0 || b === 168)) ||
    (a === 192 && b === 88 && c === 99) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224
  );
}

function isPrivateAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) return isPrivateIpv4(address);
  if (version !== 6) return true;

  const normalized = address.toLowerCase();
  const firstHextet = Number.parseInt(normalized.split(":")[0] || "0", 16);
  const isGlobalUnicast = (firstHextet & 0xe000) === 0x2000;
  const specialUse = [
    "2001:0:",   // Teredo tunnelling
    "2001:2:",   // benchmarking
    "2001:10:",  // deprecated ORCHID
    "2001:20:",  // ORCHIDv2
    "2001:db8:", // documentation
    "2002:",     // 6to4 tunnelling
    "3fff:"      // documentation
  ].some((prefix) => normalized.startsWith(prefix));

  return (
    !isGlobalUnicast || specialUse ||
    normalized === "::" || normalized === "::1" ||
    normalized.startsWith("fc") || normalized.startsWith("fd") ||
    normalized.startsWith("fe8") || normalized.startsWith("fe9") ||
    normalized.startsWith("fea") || normalized.startsWith("feb") ||
    normalized.startsWith("ff") || normalized.startsWith("::ffff:")
  );
}

/**
 * Validate the scheme/host and resolve only public IPs. The returned addresses
 * are used by the downloader as pinned DNS answers, preventing a second DNS
 * lookup from resolving the same host to a private address (DNS rebinding).
 */
export async function resolveSafeFeedUrl(value: string): Promise<{
  url: URL;
  addresses: PublicFeedAddress[];
}> {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error("آدرس فید معتبر نیست.");
  }

  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (
    url.protocol !== "https:" || url.username || url.password ||
    (url.port && url.port !== "443") || !hostname ||
    hostname === "localhost" || hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") || hostname.endsWith(".internal") ||
    hostname.endsWith(".test") || isIP(hostname) !== 0
  ) {
    throw new Error("فقط آدرس HTTPS عمومی روی پورت استاندارد قابل استفاده است.");
  }
  url.hostname = hostname;

  let addresses: PublicFeedAddress[];
  try {
    addresses = await lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new Error("دامنه فید قابل resolve نیست.");
  }

  if (!addresses.length || addresses.some((entry) => ![4, 6].includes(entry.family) || isPrivateAddress(entry.address))) {
    throw new Error("دامنه فید به آدرس IP خصوصی یا غیرعمومی اشاره می‌کند.");
  }

  return { url, addresses };
}

export async function assertSafeFeedUrl(value: string): Promise<URL> {
  return (await resolveSafeFeedUrl(value)).url;
}
