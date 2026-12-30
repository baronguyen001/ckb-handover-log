import { ccc } from '@ckb-ccc/ccc';
import type { App } from './app-state.ts';
import { ConditionEditor } from './editor.ts';
import { byId, button, client, element, readableError, Wallet } from './ui.ts';
import { RentalStore, newRental, type Rental } from './store.ts';
import { requireConsentLock, type Deployment } from './record.ts';
import { refreshRecords, loadHistory } from './chain-sync.ts';
import { setupRenter, setupVerifier } from './review.ts';
import { renderWorkspace } from './workspace.ts';
import { setupImport, pickupFile } from './actions.ts';
import { setupBackup } from './restore-ui.ts';
import { isDone } from './action-state.ts';
import { renterAddressProblem } from './renter-address.ts';
import { hideProgress } from './progress.ts';
import { renderWalletButton, setupWalletPanel, showWalletPanel } from './wallet-panel.ts';

export function startApp(deployment?: Deployment, signerSource?: (role: string) => Promise<ccc.Signer>): App {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let queue = Promise.resolve();
  let role = 'Shop';
  let addressSequence = 0;
  const wallet = new Wallet(async () => {
    render();
  });
  const editor = new ConditionEditor(changed);
  const app: App = {
    rentals: [],
    views: new Map(),
    wallet,
    editor,
    deployment,
    busy: false,
    run,
    save,
    select,
    render,
    refresh,
    tab,
    confirmAction,
    signer,
  };
  const value = (id: string) => byId<HTMLInputElement>(id).value.trim();
  function render(): void {
    renderWalletButton(wallet, app.busy);
    renderWorkspace(app);
  }
  async function run(work: () => Promise<void>): Promise<void> {
    if (app.busy) return;
    app.busy = true;
    document.querySelector('main')!.inert = true;
    byId('status').textContent = 'Working...';
    byId('status').classList.remove('error');
    byId('status').classList.add('busy');
    render();
    try {
      await work();
    } catch (error) {
      byId('status').textContent = readableError(error);
      byId('status').classList.add('error');
    } finally {
      hideProgress();
      byId('status').classList.remove('busy');
      app.busy = false;
      document.querySelector('main')!.inert = false;
      if (byId('status').textContent === 'Working...')
        byId('status').textContent = 'Ready. Your saved files are on this device.';
      render();
    }
  }
  function changed(): void {
    app.current = undefined;
    byId('status').classList.remove('error');
    scheduleSave();
  }
  function scheduleSave(): void {
    byId('save-state').textContent = 'Unsaved changes';
    clearTimeout(timer);
    timer = setTimeout(() => {
      void save().catch((error) => {
        byId('save-state').textContent = 'Not saved';
        byId('status').textContent = readableError(error);
      });
    }, 650);
  }
  async function save(): Promise<void> {
    clearTimeout(timer);
    if (!app.active) return;
    if (!app.store) throw new Error('Browser storage is unavailable. Allow site storage before creating a draft.');
    const rental = app.active;
    rental.renterName = value('renter-name');
    rental.dueDate = value('due-date');
    rental.privateNote = byId<HTMLTextAreaElement>('private-note').value;
    if (!isDone(app.views.get(rental.id)?.state)) {
      rental.renterAddress = value('renter-address');
      rental.editor = await editor.read(false);
    }
    rental.updatedAt = new Date().toISOString();
    const snapshot = structuredClone(rental);
    const pending = queue.then(() => app.store!.put(snapshot));
    queue = pending.catch(() => {});
    await pending;
    byId('save-state').textContent = 'Saved on this device';
    render();
  }
  function select(rental: Rental): void {
    clearTimeout(timer);
    app.active = rental;
    app.recordedStatus = undefined;
    app.current =
      [...rental.files].reverse().find((f) => f.document.kind === rental.editor?.document.kind) ?? rental.files.at(-1);
    byId<HTMLInputElement>('renter-name').value = rental.renterName;
    byId<HTMLInputElement>('due-date').value = rental.dueDate;
    byId<HTMLTextAreaElement>('private-note').value = rental.privateNote;
    byId<HTMLInputElement>('renter-address').value = rental.renterAddress || pickupFile(app)?.renter || '';
    editor.load(rental.editor, pickupFile(app)?.document);
    byId('comparison').hidden = true;
    byId('inline-confirm').hidden = true;
    byId('renter-address-status').textContent = '';
    document.body.classList.add('mobile-detail');
    render();
    tab('overview');
  }
  function tab(name: 'overview' | 'condition' | 'files'): void {
    for (const target of ['overview', 'condition', 'files']) {
      byId(`${target}-panel`).hidden = target !== name;
      byId(`tab-${target}`).setAttribute('aria-pressed', String(target === name));
    }
    if (name === 'condition') byId('inline-confirm').hidden = true;
  }
  function confirmAction(title: string, body: string, label: string, work: () => Promise<void>): void {
    const panel = byId('inline-confirm');
    panel.hidden = false;
    panel.replaceChildren(
      element('h2', title),
      element('p', body),
      button(
        label,
        () => {
          panel.hidden = true;
          void run(work);
        },
        true,
      ),
      button('Cancel', () => {
        panel.hidden = true;
      }),
    );
    panel.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
  async function signer(): Promise<ccc.Signer> {
    if (!wallet.signer && signerSource) await wallet.selectSigner(await signerSource(role));
    if (!wallet.signer) {
      showWalletPanel(true);
      await wallet.discover();
      throw new Error('Choose your wallet above, then repeat the action.');
    }
    await wallet.assertTestnet();
    return wallet.signer;
  }
  async function refresh(): Promise<void> {
    await refreshRecords(app);
  }
  async function create(): Promise<void> {
    if (!app.store) throw new Error('Browser storage is unavailable. Allow site storage and reload.');
    if (app.active) await save();
    const rental = newRental();
    await app.store.put(rental);
    app.rentals.unshift(rental);
    select(rental);
    tab('condition');
    byId('status').textContent = 'New pickup draft. Enter the camera and renter details. No wallet is needed yet.';
  }
  for (const id of ['new-rental', 'empty-new'])
    byId(id).onclick = () => {
      void run(create);
    };
  for (const name of ['overview', 'condition', 'files'] as const) byId(`tab-${name}`).onclick = () => tab(name);
  for (const id of ['renter-name', 'due-date', 'private-note']) byId(id).oninput = scheduleSave;
  byId('renter-address').oninput = changed;
  byId('renter-address').addEventListener('input', () => {
    const sequence = ++addressSequence;
    const address = value('renter-address');
    const target = byId('renter-address-status');
    const problem = address ? renterAddressProblem(address) : '';
    target.textContent = problem ?? 'Checking this wallet address...';
    if (problem !== undefined) return;
    void (async () => {
      try {
        const lock = (await ccc.Address.fromString(address, client)).script;
        await requireConsentLock(client, lock);
        if (sequence === addressSequence) target.textContent = 'This address type can sign as renter.';
      } catch {
        if (sequence === addressSequence)
          target.textContent =
            'Use a testnet JoyID CKB or standard CKB address. Other address types cannot sign as renter.';
      }
    })();
  });
  byId('refresh').onclick = () => {
    void run(refresh);
  };
  byId('find').onclick = () => {
    void run(() => loadHistory(app));
  };
  byId('search').oninput = render;
  byId<HTMLSelectElement>('filter').onchange = render;
  byId('mobile-back').onclick = () => {
    void run(async () => {
      await save();
      document.body.classList.remove('mobile-detail');
      byId('inline-confirm').hidden = true;
    });
  };
  for (const [id, screen, nextRole] of [
    ['shop-role', 'shop', 'Shop'],
    ['renter-role', 'renter', 'Renter'],
    ['verify-role', 'verify', 'Verifier'],
  ] as const)
    byId(id).onclick = () => {
      void run(async () => {
        if (app.active && role === 'Shop') await save();
        role = nextRole;
        app.recordedStatus = undefined;
        document.body.classList.toggle('shop-mode', nextRole === 'Shop');
        showWalletPanel(false);
        byId('restore-panel').hidden = true;
        for (const name of ['shop', 'renter', 'verify']) {
          byId(`${name}-screen`).hidden = name !== screen;
          byId(`${name}-role`).setAttribute('aria-pressed', String(name === screen));
        }
        if (signerSource) wallet.signer = undefined;
        byId('status').textContent =
          nextRole === 'Renter'
            ? 'Load the file from the shop. Review it before connecting a wallet.'
            : nextRole === 'Verifier'
              ? 'Choose a file. No wallet is needed.'
              : 'Shop workspace opened.';
      });
    };
  const discover = byId('connect').onclick;
  byId('connect').onclick = signerSource
    ? () => {
        void run(async () => {
          await wallet.selectSigner(await signerSource(role));
        });
      }
    : discover;
  setupWalletPanel(wallet);
  document.body.classList.add('shop-mode');
  setupImport(app);
  setupBackup(app);
  setupRenter(wallet, deployment, run, signer);
  setupVerifier(deployment, run, () => app.rentals.flatMap((r) => r.files));
  byId('today').textContent = new Date().toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  byId('deployment').textContent = deployment
    ? 'Testnet deployment configured.'
    : 'No testnet deployment configured. A maintainer must supply deployment.testnet.json before signing or chain checks.';
  void run(async () => {
    app.store = await RentalStore.open();
    app.rentals = await app.store.all();
    render();
    byId('status').textContent = app.rentals.length
      ? 'Saved rentals loaded. Load records from chain to check their current state.'
      : 'Start a new pickup or restore a backup. No wallet is needed for a local draft.';
    // Reading the chain needs only the shop's public address, which saved files already have.
    const sent = app.rentals.find((rental) => rental.txHashes.length && rental.files.length);
    if (!deployment || !sent) return;
    byId<HTMLInputElement>('shop-address').value ||= sent.files[0].shop;
    try {
      await refreshRecords(app);
    } catch {
      byId('status').textContent =
        'Saved rentals loaded, but the chain could not be read. Try Load records from chain.';
    }
  });
  return app;
}
