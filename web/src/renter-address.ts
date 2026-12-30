// Why this text cannot be the renter's address, or undefined when it looks like a testnet address.
export function renterAddressProblem(address: string): string | undefined {
  if (!address) return "Paste the renter's testnet address. It starts with ckt1.";
  if (address.startsWith('ckb1'))
    return 'This is a mainnet address (ckb1). This app runs on testnet: the renter opens this page, connects under Wallet and copies the ckt1 address shown there.';
  if (!address.startsWith('ckt1')) return 'This is not a CKB testnet address. It must start with ckt1.';
  return undefined;
}
