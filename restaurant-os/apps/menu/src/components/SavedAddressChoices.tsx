import type { SavedAddress } from '../state/customer';
import { Icon } from './Icon';
import '../shop-address-choices.css';

export function SavedAddressChoices({ addresses, selected, disabled, onSelect, onNew }: {
  addresses: Array<SavedAddress & { street?: string; city?: string }>;
  selected?: { postalCode: string; number: string } | null;
  disabled?: boolean;
  onSelect(address: SavedAddress): void;
  onNew(): void;
}) {
  return <fieldset className="shop-saved-addresses" disabled={disabled}><legend className="shop-sr">Escolha um endereço</legend>
    {addresses.map(address => <label className="shop-saved-address" key={address.id}>
      <input type="radio" name="saved-delivery-address" checked={selected?.postalCode.replace(/\D/g, '') === address.postalCode.replace(/\D/g, '') && selected?.number === address.number} onChange={() => onSelect(address)} />
      <span><strong>{address.label}</strong><small>{address.street ? `${address.street}, ${address.number}` : `CEP ${address.postalCode} · ${address.number}`}{address.city ? ` · ${address.city}` : ''}</small></span>
    </label>)}
    <button type="button" className="shop-saved-addresses__new" onClick={onNew}><Icon name="plus" />Novo endereço</button>
  </fieldset>;
}
