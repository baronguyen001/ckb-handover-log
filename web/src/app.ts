import { ccc } from '@ckb-ccc/ccc';
import { Wallet, byId, element, readableError, client, setUiLanguage, trackTransaction } from './ui.ts';
import { documentHash, documentDiff, photoHash, resizePhoto, type Document, type Photo } from './document.ts';
import {
  buildRecord,
  checkShopDraft,
  decodeData,
  listRecords,
  recordArgs,
  signFrozen,
  type Deployment,
} from './record.ts';
import {
  downloadExchange,
  makeExchange,
  readExchangeFile,
  renterSign,
  saveDraft,
  shopSign,
  transaction,
  type Exchange,
} from './exchange.ts';
const words: Record<string, [string, string]> = {
  title: ['Biên bản giao–trả thiết bị', 'Equipment handover'],
  role: ['Vai trò', 'Role'],
  connect: ['Nối ví', 'Connect wallet'],
  document: ['Tình trạng thiết bị', 'Condition document'],
  shopAddress: ['Địa chỉ tiệm', 'Shop address'],
  renterAddress: ['Địa chỉ người thuê', 'Renter address'],
  item: ['Thiết bị', 'Equipment'],
  serial: ['Số sê-ri', 'Serial number'],
  action: ['Thao tác', 'Action'],
  handover: ['Giao thiết bị', 'Hand over'],
  return: ['Trả thiết bị', 'Return'],
  close: ['Đóng một mình', 'Close alone'],
  checklist: ['Danh mục kiểm tra', 'Checklist'],
  addCheck: ['Thêm mục', 'Add item'],
  photos: ['Ảnh · tối đa 6 ảnh, JPEG tối đa 1600 px', 'Photos · up to 6, JPEG at most 1600 px'],
  note: ['Ghi chú', 'Notes'],
  draft: ['Chuẩn bị bản nháp', 'Prepare draft'],
  exchange: ['File trao đổi', 'Exchange file'],
  import: ['Nạp / kiểm tra file JSON', 'Import / verify JSON'],
  export: ['Xuất file', 'Export file'],
  sign: ['Ký tài liệu đã xem', 'Sign reviewed document'],
  send: ['Tiệm: ký và gửi', 'Shop: sign and send'],
  records: ['Biên bản', 'Records'],
  refresh: ['Tải lại', 'Refresh'],
  lookup: ['Mã giao dịch (tuỳ chọn; xem cả biên bản đã gỡ)', 'Transaction hash (optional; view spent records too)'],
  find: ['Xem giao dịch', 'View transaction'],
  status: ['Trạng thái', 'Status'],
  privacy: [
    'Hai bên giữ file trao đổi. Hash ảnh phát hiện chỉnh sửa, không chứng minh ai gây hư hỏng.',
    'Keep exchange files with both parties. Photo hashes detect edits; they do not prove who caused damage.',
  ],
};
const steps = (shop: boolean): string[] =>
  shop
    ? [
        tr('Ghi tình trạng máy, chụp ảnh, chuẩn bị bản nháp.', 'Record the condition, add photos, prepare a draft.'),
        tr('Xuất file, gửi người thuê ký.', 'Export the file and give it to the renter to sign.'),
        tr('Nạp file người thuê đã ký, rồi ký và gửi.', 'Import the signed file, then sign and send.'),
        tr(
          'Lúc trả máy: chọn biên bản bên dưới, chọn thao tác Trả thiết bị, làm lại ba bước trên.',
          'At return: select the record below, set the action to Return, repeat the three steps.',
        ),
      ]
    : [
        tr('Nạp file tiệm gửi.', 'Import the file from the shop.'),
        tr(
          'Xem kỹ ảnh và danh mục kiểm tra. Sai thì đừng ký.',
          'Check the photos and checklist. If anything is wrong, do not sign.',
        ),
        tr('Ký, rồi xuất file gửi lại tiệm. Giữ một bản.', 'Sign, then export the file back to the shop. Keep a copy.'),
      ];
let language = navigator.language.toLowerCase().startsWith('vi') ? 0 : 1;
const tr = (vi: string, en: string) => (language === 0 ? vi : en);
export function startApp(deployment?: Deployment, signerSource?: (role: string) => Promise<ccc.Signer>): void {
  const status = byId('status');
  let busy = false;
  let current: Exchange | undefined;
  let photos: Photo[] = [];
  let selected: ccc.Cell | undefined;
  const documents = new Map<string, Exchange>();
  let shownCells: ccc.Cell[] = [];
  let showingHistory = false;
  let historyHead: ccc.Hex | undefined;
  const wallet = new Wallet(async () => {
    await wallet.balance();
    updateButtons();
  });
  const value = (id: string) => byId<HTMLInputElement>(id).value.trim();
  function translate(): void {
    setUiLanguage(language === 0);
    document.documentElement.lang = language === 0 ? 'vi' : 'en';
    for (const node of document.querySelectorAll<HTMLElement>('[data-i18n]'))
      node.textContent = words[node.dataset.i18n!]?.[language] ?? node.textContent;
    byId('deployment').textContent = deployment
      ? tr('Hợp đồng handover · testnet', 'Handover contract · testnet')
      : tr(
          'Chưa cấu hình hợp đồng. Dùng deploy.html để đăng mã.',
          'Contract is not configured. Use deploy.html to publish code.',
        );
    if (current) review(current);
    void display(shownCells, showingHistory);
    if (selected) compare(selected);
    if (wallet.signer) void wallet.balance();
    updateButtons();
  }
  function updateButtons(): void {
    const shop = value('role') === 'Shop';
    byId('shop-form').hidden = !shop;
    byId('steps').replaceChildren(...steps(shop).map((text) => element('li', text)));
    byId<HTMLButtonElement>('draft').disabled = busy || !shop || !wallet.signer || !deployment;
    byId<HTMLButtonElement>('export').disabled = busy || !current;
    byId<HTMLButtonElement>('sign').disabled =
      busy || shop || !wallet.signer || !deployment || current?.stage !== 'draft' || current.action === 'close';
    byId<HTMLButtonElement>('send').disabled =
      busy || !shop || !wallet.signer || !deployment || current?.stage !== 'renter-signed';
    byId<HTMLButtonElement>('close-send').hidden = !shop || current?.action !== 'close';
    byId<HTMLButtonElement>('close-send').disabled = busy || !wallet.signer || !deployment;
    byId('close-send').textContent = tr('Tiệm: đóng một mình và gửi', 'Shop: close alone and send');
    byId<HTMLButtonElement>('connect').disabled = busy || wallet.busy;
    for (const id of ['role', 'import', 'photos', 'refresh', 'find']) byId<HTMLInputElement>(id).disabled = busy;
  }
  async function run(work: () => Promise<void>): Promise<void> {
    if (busy) return;
    busy = true;
    updateButtons();
    status.textContent = tr('Đang xử lý…', 'Working…');
    try {
      await work();
    } catch (error) {
      status.textContent = tr('Chưa hoàn tất: ', 'Could not complete: ') + readableError(error);
    } finally {
      busy = false;
      updateButtons();
    }
  }
  function addCheck(label = '', ok = true, note = ''): void {
    const row = element('div');
    row.className = 'check-row';
    const check = element('input');
    check.type = 'checkbox';
    check.checked = ok;
    check.setAttribute('aria-label', tr('Đạt', 'OK'));
    const name = element('input');
    name.value = label;
    name.maxLength = 200;
    name.setAttribute('aria-label', tr('Hạng mục', 'Checklist item'));
    const memo = element('input');
    memo.value = note;
    memo.maxLength = 2000;
    memo.dataset.note = '';
    memo.placeholder = tr('Ghi chú', 'Note');
    memo.setAttribute('aria-label', memo.placeholder);
    const remove = element('button', '×');
    remove.setAttribute('aria-label', tr('Bỏ mục', 'Remove item'));
    remove.onclick = () => row.remove();
    row.append(check, name, memo, remove);
    byId('checklist').append(row);
  }
  const templates =
    language === 0
      ? ['Thân máy', 'Màn hình', 'Ống kính', 'Pin', 'Sạc', 'Thẻ nhớ', 'Dây đeo']
      : ['Camera body', 'Screen', 'Lens', 'Battery', 'Charger', 'Memory card', 'Strap'];
  templates.forEach((label) => addCheck(label));
  function showPhotos(target: HTMLElement, images: Photo[]): void {
    target.replaceChildren();
    for (const photo of images) {
      const figure = element('figure');
      const image = element('img');
      image.src = photo.data;
      image.alt = photo.name;
      figure.append(image, element('figcaption', photo.name));
      target.append(figure);
    }
  }
  function review(file: Exchange): void {
    const panel = byId('review');
    panel.replaceChildren(element('h3', `${file.action} · ${file.stage}`));
    panel.append(
      element('p', `${tr('Tiệm', 'Shop')}: ${file.shop}`),
      element('p', `${tr('Người thuê', 'Renter')}: ${file.renter}`),
    );
    panel.append(element('p', `${file.document.item.name} · ${file.document.item.serial}`));
    for (const row of file.document.checklist)
      panel.append(element('p', `${row.ok ? tr('Đạt', 'OK') : tr('Chưa đạt', 'Issue')}: ${row.label} — ${row.note}`));
    panel.append(
      element('p', file.document.note),
      element('p', `${tr('Giờ tài liệu (tự khai)', 'Document time (self-reported)')}: ${file.document.createdAt}`),
      element('p', `${tr('Hash tài liệu', 'Document hash')}: ${documentHash(file.document)}`),
    );
    const gallery = element('div');
    gallery.className = 'photo-grid';
    showPhotos(gallery, file.photos);
    panel.append(gallery);
    if (file.action === 'close')
      panel.append(element('p', tr('Một bên đóng, người thuê chưa ký', 'Closed by shop alone; renter has not signed')));
  }
  function compare(cell: ccc.Cell): void {
    const data = decodeData(cell.outputData);
    const container = byId('comparison');
    container.replaceChildren();
    for (const [title, hash] of [
      [tr('Lúc giao', 'At handover'), data.handoverHash],
      [tr('Lúc trả / đóng', 'At return / close'), data.closingHash],
    ]) {
      const side = element('div');
      side.append(element('h3', title));
      const file = documents.get(hash);
      if (file) {
        side.append(element('p', `${file.document.item.name}: ${file.document.note}`));
        for (const c of file.document.checklist)
          side.append(element('p', `${c.label}: ${c.ok ? tr('Đạt', 'OK') : tr('Chưa đạt', 'Issue')} ${c.note}`));
        const gallery = element('div');
        showPhotos(gallery, file.photos);
        side.append(gallery);
      } else
        side.append(
          element(
            'p',
            tr(
              'Nạp file gốc để xem ảnh và kiểm khớp hash.',
              'Load the original file to view photos and verify its hash.',
            ),
          ),
        );
      container.append(side);
    }
  }
  async function timeline(cell: ccc.Cell): Promise<void> {
    const target = byId('timeline');
    target.replaceChildren(element('h3', tr('Mốc thời gian từ chain', 'Timeline from chain')));
    const type = cell.cellOutput.type!;
    let hash = historyHead ?? cell.outPoint.txHash;
    const seen = new Set<string>();
    for (let n = 0; n < 4 && !seen.has(hash); n++) {
      seen.add(hash);
      const result = await client.getTransaction(hash);
      if (!result) break;
      const header = result.blockHash ? await client.getHeaderByHash(result.blockHash) : undefined;
      const index = result.transaction.outputs.findIndex((o) => o.type?.eq(type));
      const state =
        index >= 0 ? stateLabel(decodeData(result.transaction.outputsData[index]).state) : tr('Đã gỡ', 'Removed');
      target.append(
        element(
          'p',
          `${header ? new Date(Number(header.timestamp)).toLocaleString(language === 0 ? 'vi-VN' : 'en-GB') : tr('Chưa xác nhận', 'Not committed')} · ${state} · ${hash}`,
        ),
      );
      let parent: ccc.Cell | undefined;
      for (const input of result.transaction.inputs) {
        const previous = await client.getCell(input.previousOutput);
        if (previous?.cellOutput.type?.eq(type)) {
          parent = previous;
          break;
        }
      }
      if (!parent) break;
      hash = parent.outPoint.txHash;
    }
  }
  function stateLabel(state: number): string {
    return state === 1
      ? tr('Đang thuê · OUT', 'On rent · OUT')
      : state === 2
        ? tr('Đã trả · RETURNED', 'Returned · RETURNED')
        : tr(
            'CLOSED_BY_SHOP — một bên đóng, người thuê chưa ký',
            'CLOSED_BY_SHOP — closed by shop alone; renter has not signed',
          );
  }
  async function display(cells: ccc.Cell[], historical = false): Promise<void> {
    shownCells = cells;
    showingHistory = historical;
    const list = byId('records');
    list.replaceChildren();
    if (!cells.length) list.append(element('p', tr('Chưa có biên bản.', 'No records found.')));
    for (const cell of cells) {
      const data = decodeData(cell.outputData);
      const article = element('article');
      article.append(
        element(
          'h3',
          historical && historyHead && historyHead !== cell.outPoint.txHash
            ? tr('Đã gỡ · REMOVED', 'Removed · REMOVED')
            : stateLabel(data.state),
        ),
        element('p', cell.cellOutput.type!.args.slice(72, 136)),
      );
      if (data.state === 3) article.className = 'warning';
      const open = element('button', tr('Chọn / xem', 'Select / view'));
      open.onclick = () => {
        void run(async () => {
          selected = cell;
          for (const node of list.children) node.classList.remove('selected');
          article.classList.add('selected');
          compare(cell);
          await timeline(cell);
          status.textContent = tr('Đã chọn biên bản.', 'Record selected.');
        });
      };
      article.append(open);
      if (!historical && data.state !== 1) {
        const remove = element('button', tr('Gỡ biên bản, thu hồi CKB', 'Remove record, recover CKB'));
        let armed = false;
        remove.onclick = () => {
          if (!armed) {
            armed = true;
            remove.textContent = tr('Bấm lại để gỡ', 'Click again to remove');
            return;
          }
          void run(async () => {
            if (!wallet.signer || !deployment) throw new Error(tr('Nối ví tiệm.', 'Connect the shop wallet.'));
            await wallet.assertTestnet();
            const tx = await buildRecord(wallet.signer, deployment, 'remove', undefined, undefined, cell);
            const signed = await signFrozen(wallet.signer, tx);
            await trackTransaction(await client.sendTransaction(signed), status);
            await load();
          });
        };
        article.append(remove);
      }
      list.append(article);
    }
  }
  async function load(): Promise<void> {
    historyHead = undefined;
    if (!deployment) throw new Error(tr('Chưa cấu hình hợp đồng.', 'Contract is not configured.'));
    let address = value('shop-address');
    if (!address && wallet.signer && value('role') === 'Shop') address = await wallet.signer.getRecommendedAddress();
    if (!address) throw new Error(tr('Điền địa chỉ tiệm.', 'Enter the shop address.'));
    const lock = (await ccc.Address.fromString(address, client)).script;
    await display(await listRecords(client, deployment, lock));
    status.textContent = tr('Đã tải biên bản.', 'Records loaded.');
  }
  // Photos taken at handover must not slip into the return document.
  function clearPhotos(): void {
    photos = [];
    byId<HTMLInputElement>('photos').value = '';
    showPhotos(byId('photo-preview'), photos);
  }
  byId('language').onclick = () => {
    language = 1 - language;
    translate();
  };
  byId('add-check').onclick = () => {
    if (byId('checklist').children.length < 40) addCheck();
  };
  byId<HTMLInputElement>('photos').onchange = () => {
    void run(async () => {
      const files = [...(byId<HTMLInputElement>('photos').files ?? [])];
      if (files.length > 6) throw new Error(tr('Tối đa 6 ảnh.', 'At most 6 photos.'));
      const next: Photo[] = [];
      for (const f of files) next.push(await resizePhoto(f));
      if (new Set(next.map((p) => p.name)).size !== next.length)
        throw new Error(tr('Tên ảnh bị trùng.', 'Duplicate photo names.'));
      photos = next;
      showPhotos(byId('photo-preview'), photos);
      status.textContent = tr('Đã thu nhỏ ảnh.', 'Photos resized.');
    });
  };
  byId('draft').onclick = () => {
    void run(async () => {
      const signer = wallet.signer;
      if (!signer || !deployment || value('role') !== 'Shop')
        throw new Error(tr('Nối ví tiệm.', 'Connect the shop wallet.'));
      await wallet.assertTestnet(signer);
      const shopAddress = await signer.getRecommendedAddress();
      if (value('shop-address') && value('shop-address') !== shopAddress)
        throw new Error(tr('Địa chỉ tiệm không khớp ví.', 'Shop address does not match the wallet.'));
      byId<HTMLInputElement>('shop-address').value = shopAddress;
      const kind = value('action') as Document['kind'];
      const doc: Document = {
        v: 1,
        kind,
        salt: ccc.hexFrom(crypto.getRandomValues(new Uint8Array(32))),
        item: { name: value('item-name'), serial: value('item-serial') },
        checklist: [...byId('checklist').children].map((row) => {
          const inputs = row.querySelectorAll('input');
          return { label: inputs[1].value, ok: inputs[0].checked, note: inputs[2].value };
        }),
        photos: await Promise.all(photos.map(async (p) => ({ name: p.name, sha256: await photoHash(p.data) }))),
        note: value('note'),
        createdAt: new Date().toISOString(),
        ...(kind === 'handover' ? {} : { handoverHash: selected ? decodeData(selected.outputData).handoverHash : '' }),
      };
      const renterAddress = value('renter-address');
      const renterLock = (await ccc.Address.fromString(renterAddress, client)).script;
      const tx = await buildRecord(signer, deployment, kind, doc, renterLock, selected);
      if (wallet.signer !== signer)
        throw new Error(tr('Ví đã đổi, hãy làm lại.', 'Wallet changed; rebuild the draft.'));
      current = makeExchange(tx, doc, photos, shopAddress, renterAddress);
      // Only the body fingerprint is persisted, never photos or private keys.
      localStorage.setItem(`handover-draft:${current.draftHash}`, JSON.stringify(saveDraft(current)));
      documents.set(documentHash(doc), current);
      review(current);
      status.textContent =
        kind === 'close'
          ? tr(
              'Xem lại trước khi đóng một mình. Người thuê chưa ký.',
              'Review before closing alone. The renter has not signed.',
            )
          : tr(
              'Bản nháp đã lưu. Xuất file gửi người thuê; tiệm ký sau cùng.',
              'Draft saved. Export it for the renter; the shop signs last.',
            );
    });
  };
  byId<HTMLInputElement>('import').onchange = () => {
    void run(async () => {
      const input = byId<HTMLInputElement>('import');
      const file = input.files?.[0];
      input.value = '';
      if (!file) return;
      const incoming = await readExchangeFile(file);
      const previous = current;
      current = incoming;
      documents.set(documentHash(current.document), current);
      review(current);
      let result = tr(
        'Ảnh khớp tài liệu. Chưa xác minh trên chain.',
        'Photos match the document. Chain verification pending.',
      );
      if (previous && previous.document.kind === current.document.kind) {
        const changes = documentDiff(previous.document, current.document);
        if (changes.length) result += '\n' + tr('Mục thay đổi: ', 'Changed fields: ') + changes.join(', ');
      }
      if (selected) {
        compare(selected);
        const d = decodeData(selected.outputData);
        const expected = current.action === 'handover' ? d.handoverHash : d.closingHash;
        const original = documents.get(expected);
        if (original && documentHash(current.document) !== expected)
          result +=
            '\n' +
            tr('Mục lệch với bản gốc: ', 'Fields differing from original: ') +
            documentDiff(original.document, current.document).join(', ');
        result +=
          '\n' +
          (d.state === 1 && current.action !== 'handover'
            ? tr(
                'Biên bản này chưa ghi lần trả, nên chưa có gì để đối chiếu.',
                'This record has no return on chain yet, so there is nothing to compare.',
              )
            : documentHash(current.document) === expected
              ? tr('KHỚP hash trên chain.', 'MATCHES the chain hash.')
              : tr(
                  'KHÔNG KHỚP hash trên chain. File bị sửa hoặc thuộc biên bản khác.',
                  'DOES NOT MATCH the chain hash. File was edited or belongs to another record.',
                ));
      }
      status.textContent = result;
    });
  };
  byId('export').onclick = () => {
    if (current) downloadExchange(current);
  };
  byId('close-send').onclick = () => {
    void run(async () => {
      const signer = wallet.signer;
      if (!signer || !current || current.action !== 'close' || value('role') !== 'Shop') return;
      const saved = localStorage.getItem(`handover-draft:${current.draftHash}`);
      if (!saved)
        throw new Error(
          tr('Không có bản nháp gốc trong trình duyệt này.', 'Original draft is missing in this browser.'),
        );
      const fingerprint = JSON.parse(saved);
      if (fingerprint.documentHash !== documentHash(current.document))
        throw new Error(tr('Tài liệu đã đổi.', 'Document changed.'));
      const tx = transaction(current);
      checkShopDraft(tx, fingerprint);
      if (!(await signer.getAddressObjs()).some((a) => a.toString() === current!.shop))
        throw new Error(tr('Nối đúng ví tiệm.', 'Connect the matching shop wallet.'));
      await wallet.assertTestnet(signer);
      const signed = await signFrozen(signer, tx);
      if (wallet.signer !== signer) throw new Error(tr('Ví đã đổi.', 'Wallet changed.'));
      await trackTransaction(await client.sendTransaction(signed), status);
      await load();
    });
  };
  byId('sign').onclick = () => {
    void run(async () => {
      const signer = wallet.signer;
      if (!signer || !deployment || !current || value('role') !== 'Renter') return;
      await wallet.assertTestnet(signer);
      current = await renterSign(signer, deployment, current);
      if (wallet.signer !== signer) throw new Error(tr('Ví đã đổi.', 'Wallet changed.'));
      review(current);
      status.textContent = tr(
        'Người thuê đã ký. Xuất file gửi lại tiệm.',
        'Renter signed. Export the file back to the shop.',
      );
    });
  };
  byId('send').onclick = () => {
    void run(async () => {
      const signer = wallet.signer;
      if (!signer || !current || value('role') !== 'Shop') return;
      const saved = localStorage.getItem(`handover-draft:${current.draftHash}`);
      if (!saved)
        throw new Error(
          tr(
            'Không có bản nháp gốc trong trình duyệt này. Dùng trình duyệt của tiệm đã tạo nháp.',
            'Original draft is missing. Use the shop browser that created this draft.',
          ),
        );
      await wallet.assertTestnet(signer);
      const signed = await shopSign(signer, current, JSON.parse(saved));
      if (wallet.signer !== signer) throw new Error(tr('Ví đã đổi.', 'Wallet changed.'));
      await trackTransaction(await client.sendTransaction(signed), status);
      clearPhotos();
      await load();
      status.textContent = tr(
        'Đã ghi lên chain. Hai bên giữ file đã ký.',
        'Recorded on chain. Both parties should keep the signed file.',
      );
    });
  };
  byId('refresh').onclick = () => {
    void run(load);
  };
  byId('find').onclick = () => {
    void run(async () => {
      if (!deployment || !/^0x[0-9a-f]{64}$/i.test(value('lookup')))
        throw new Error(tr('Điền mã giao dịch 32 byte.', 'Enter a 32-byte transaction hash.'));
      const result = await client.getTransaction(value('lookup'));
      if (!result || result.status !== 'committed')
        throw new Error(tr('Chưa tìm thấy giao dịch đã xác nhận.', 'Committed transaction not found.'));
      historyHead = value('lookup') as ccc.Hex;
      const cells: ccc.Cell[] = [];
      for (const [i, o] of result.transaction.outputs.entries()) {
        try {
          if (o.type) {
            recordArgs(deployment, o.type);
            cells.push(
              ccc.Cell.from({
                outPoint: { txHash: value('lookup'), index: i },
                cellOutput: o,
                outputData: result.transaction.outputsData[i],
              }),
            );
          }
        } catch {
          /* Not this deployment. */
        }
      }
      if (!cells.length)
        for (const input of result.transaction.inputs) {
          const c = await client.getCell(input.previousOutput);
          if (c?.cellOutput.type) {
            try {
              recordArgs(deployment, c.cellOutput.type);
              cells.push(c);
            } catch {
              /* Other type. */
            }
          }
        }
      await display(cells, true);
      if (cells[0]) {
        selected = cells[0];
        compare(selected);
        await timeline(selected);
      }
      status.textContent = tr('Đã tải lịch sử.', 'History loaded.');
    });
  };
  byId<HTMLSelectElement>('role').onchange = () => {
    void run(async () => {
      if (signerSource) await wallet.selectSigner(await signerSource(value('role')));
      updateButtons();
      status.textContent = tr('Đã đổi vai.', 'Role changed.');
    });
  };
  translate();
  if (signerSource) {
    byId('connect').onclick = () => {
      void run(async () => {
        await wallet.selectSigner(await signerSource(value('role')));
      });
    };
    void run(async () => {
      await wallet.selectSigner(await signerSource(value('role')));
      status.textContent = tr('Ví sẵn sàng.', 'Wallet ready.');
    });
  }
}
