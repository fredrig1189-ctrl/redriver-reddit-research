import { lookup } from "node:dns";
import ipaddr from "ipaddr.js";

function isPublic(address) {
  try {
    const parsed = ipaddr.process(address);
    if (parsed.range() !== "unicast") return false;
    // Reject IPv6 space outside global unicast, including legacy IPv4-compatible forms.
    return parsed instanceof ipaddr.IPv4 ||
      parsed.match(ipaddr.IPv6.parse("2000::"), 3);
  } catch {
    return false;
  }
}

// Resolve and validate during connection establishment. Undici connects to the
// vetted addresses returned here, without performing another DNS resolution.
export function createPublicLookup(resolve = lookup) {
  return (hostname, options, callback) => {
    resolve(hostname, { all: true }, (error, addresses) => {
      if (error) return callback(error, "", 4);
      if (!addresses.length || addresses.some(a => !isPublic(a.address))) {
        return callback(new Error("Non-public DNS destination"), "", 4);
      }
      if (options.all) return callback(null, addresses);
      const selected = addresses.find(a => !options.family || a.family === options.family);
      if (!selected) return callback(new Error("No public address for requested family"), "", 4);
      return callback(null, selected.address, selected.family);
    });
  };
}
