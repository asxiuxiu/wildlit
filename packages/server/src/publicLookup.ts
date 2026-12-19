import { lookup, type LookupAddress } from 'node:dns';
import { BlockList, isIP, type LookupFunction } from 'node:net';

// 跳过 IANA 特殊用途地址和组播。IPv6 只接受全球单播，排除过渡、协议和文档前缀。
const reserved = new BlockList();
for (const cidr of [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12',
  '192.0.0.0/24', '192.0.2.0/24', '192.31.196.0/24', '192.52.193.0/24', '192.88.99.0/24',
  '192.168.0.0/16', '192.175.48.0/24', '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24',
  '224.0.0.0/3', '2001::/23', '2001:db8::/32', '2002::/16', '2620:4f:8000::/48', '3fff::/20',
]) {
  const [address, bits] = cidr.split('/');
  reserved.addSubnet(address, Number(bits), address.includes(':') ? 'ipv6' : 'ipv4');
}
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
function isPublic({ address, family }: LookupAddress) {
  if (isIP(address) !== family || address.includes('%')) return false;
  return family === 4 ? !reserved.check(address) : globalV6.check(address, 'ipv6') && !reserved.check(address, 'ipv6');
}

// 直接在 HTTPS 套接字的 lookup 回调中检查并交付地址，避免复用连接或二次解析时改变目标。
export const publicLookup: LookupFunction = (host, options, callback) => {
  lookup(host, { all: true, order: 'ipv4first' }, (error, addresses) => {
    if (error || !addresses.length || !addresses.every(isPublic)) {
      callback(error ?? new Error('非公网地址'), '');
    } else if (options.all) callback(null, addresses);
    else callback(null, addresses[0].address, addresses[0].family);
  });
};
