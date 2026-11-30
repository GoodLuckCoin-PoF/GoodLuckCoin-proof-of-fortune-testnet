import { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Layers,
  Search,
  Shield,
  Users,
  X,
} from 'lucide-react';
import { date, luckPoints, money, tonAddress, type State } from './api';
import { participantName, t, type Language } from './i18n';

export function Blocks({ state, language }: { state: State; language: Language }) {
  const tr = (text: string) => t(language, text);
  const [search, setSearch] = useState('');
  const [validator, setValidator] = useState('');
  const [round, setRound] = useState('');
  const [grouped, setGrouped] = useState(true);
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [participantBlock, setParticipantBlock] = useState<State['blocks'][number] | null>(null);
  const walletLink = (wallet: string | undefined, compact = false) => {
    if (!wallet) return <span className="block-wallet-empty">{tr('Кошелёк не подключён')}</span>;
    const friendly = tonAddress(wallet);
    return (
      <a
        className="block-wallet-link mono"
        href={`https://tonviewer.com/${encodeURIComponent(friendly)}`}
        target="_blank"
        rel="noopener noreferrer"
        title={`${tr('Открыть в TON Viewer')}: ${friendly}`}
      >
        {compact ? `${friendly.slice(0, 8)}…${friendly.slice(-6)}` : friendly}
      </a>
    );
  };
  const blocks = useMemo(
    () =>
      state.blocks.filter((block) => {
        const query = search.toLowerCase();
        return (
          (!query ||
            String(block.number).includes(query) ||
            block.hash.toLowerCase().includes(query)) &&
          (!validator ||
            block.validators.some((item) =>
              `${item.name} ${item.wallet || ''} ${item.publicKey || ''}`
                .toLowerCase()
                .includes(validator.toLowerCase()),
            )) &&
          (!round || block.round_id.toLowerCase().includes(round.toLowerCase()))
        );
      }),
    [state.blocks, search, validator, round],
  );
  const groups: [string, State['blocks']][] = grouped
    ? Object.entries(
        blocks.reduce<Record<string, State['blocks']>>((result, block) => {
          const key = block.round_id || 'unknown';
          (result[key] ??= []).push(block);
          return result;
        }, {}),
      )
    : [['all', blocks]];
  function toggle(number: number) {
    setExpanded((current) => {
      const next = new Set(current);
      next.has(number) ? next.delete(number) : next.add(number);
      return next;
    });
  }
  function exportBlocks(format: 'json' | 'csv') {
    let content: string, type: string;
    if (format === 'json') {
      content = JSON.stringify(blocks, null, 2);
      type = 'application/json';
    } else {
      const rows = [
        [
          'Block Number',
          'Timestamp',
          'Round ID',
          'VRF Hash',
          'Validator',
          'Validator Public Key',
          'Validator Wallet',
          'Transaction ID',
          'Transaction Type',
          'Amount',
        ],
      ];
      for (const block of blocks) {
        const common = [
          String(block.number),
          new Date(block.created_at).toISOString(),
          block.round_id,
          block.hash,
          block.validators.map((v) => v.name).join('; '),
          block.validators.map((v) => v.publicKey || '').join('; '),
          block.validators.map((v) => v.wallet || '').join('; '),
        ];
        if (!block.transactions.length) rows.push([...common, '', '', '']);
        else
          for (const transaction of block.transactions)
            rows.push([...common, transaction.id, transaction.type, String(transaction.amount)]);
      }
      content = rows
        .map((row) => row.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(','))
        .join('\n');
      type = 'text/csv;charset=utf-8';
    }
    const url = URL.createObjectURL(new Blob([content], { type }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `blocks-${Date.now()}.${format}`;
    link.click();
    URL.revokeObjectURL(url);
  }
  return (
    <div className="stack blocks-page">
      <section className="card stack chain-card blocks-hero">
        <h1>{tr('Валидация блоков')}</h1>
        <p className="muted">
          {tr('Просмотр истории блокчейна с VRF хэшами и информацией о валидаторах')}
        </p>
      </section>
      <section className="card stack block-browser">
        <div className="block-filters">
          <label>
            <Search size={16} />
            <input
              aria-label={tr('Поиск по номеру блока или VRF хэшу…')}
              placeholder={tr('Поиск по номеру блока или VRF хэшу…')}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          <input
            aria-label={tr('Фильтр по валидатору…')}
            placeholder={tr('Фильтр по валидатору…')}
            value={validator}
            onChange={(event) => setValidator(event.target.value)}
          />
          <input
            aria-label={tr('Фильтр по раунду…')}
            placeholder={tr('Фильтр по раунду…')}
            value={round}
            onChange={(event) => setRound(event.target.value)}
          />
        </div>
        <div className="block-tools">
          <button className="secondary" onClick={() => setGrouped((value) => !value)}>
            {grouped ? tr('Разгруппировать') : tr('Группировать')}
          </button>
          <button className="secondary" onClick={() => exportBlocks('json')}>
            <Download size={15} /> JSON
          </button>
          <button className="secondary" onClick={() => exportBlocks('csv')}>
            <Download size={15} /> CSV
          </button>
        </div>
        {!blocks.length && (
          <div className="block-empty">
            <strong>{tr('Блоки не найдены')}</strong>
            <p className="muted">{tr('Попробуйте изменить параметры поиска')}</p>
          </div>
        )}
        {groups.map(([group, items]) => (
          <div className="block-group" key={group}>
            {grouped && (
              <h2>
                {group === 'unknown' ? tr('Неизвестный раунд') : group}{' '}
                <small>
                  ({items.length} {tr('блоков')})
                </small>
              </h2>
            )}
            {items.map((block) => {
              const open = expanded.has(block.number);
              return (
                <article className="inset chain-block" key={block.number}>
                  <button
                    className="block-summary"
                    onClick={() => toggle(block.number)}
                    aria-expanded={open}
                  >
                    <span className="block-symbol">
                      <Layers size={22} />
                    </span>
                    <span>
                      <strong>
                        {tr('Блок')} #{block.number}
                      </strong>
                      <small>{date(block.created_at, language)}</small>
                    </span>
                    {open ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
                  </button>
                  <div className="block-overview">
                    <div>
                      <small>{tr('VRF Хэш')}</small>
                      <code>
                        {block.hash.slice(0, 8)}…{block.hash.slice(-8)}
                      </code>
                      <button
                        className="copy-icon"
                        aria-label="Copy VRF"
                        onClick={() => navigator.clipboard.writeText(block.hash)}
                      >
                        <Copy size={14} />
                      </button>
                    </div>
                    <div>
                      <small>{tr('Валидатор — победитель')}</small>
                      <strong>{block.validators.length}</strong>
                    </div>
                    <div>
                      <small>{tr('Транзакции')}</small>
                      <strong>{block.transactions.length}</strong>
                    </div>
                  </div>
                  {open && (
                    <div className="block-details stack">
                      <div>
                        <small>{tr('Полный VRF Хэш')}</small>
                        <code className="wrap">{block.hash}</code>
                      </div>
                      <div>
                        <small>{tr('Публичный ключ валидатора')}</small>
                        <code className="wrap">{block.validators[0]?.publicKey || '—'}</code>
                      </div>
                      <div>
                        <small>{tr('Публичный кошелёк валидатора')}</small>
                        {walletLink(
                          block.transactions.find((item) => item.type === 'reward')?.wallet ||
                            block.validators[0]?.wallet,
                        )}
                      </div>
                      <div>
                        <small>{tr('ID Раунда')}</small>
                        <code className="wrap">{block.round_id}</code>
                      </div>
                      <div className="stack">
                        <h3>{tr('Валидатор — победитель')}</h3>
                        {block.validators.map((item, index) => (
                          <div className="validator-entry" key={index}>
                            <p className="validator-row">
                              <Shield size={16} />
                              {participantName(language, item.name)} · Luck Level{' '}
                              {luckPoints(item.luckLevel, language)} {tr('пункта')}
                            </p>
                          </div>
                        ))}
                      </div>
                      <div className="stack">
                        <h3>{tr('Транзакции')}</h3>
                        {!block.transactions.length && <p className="muted">{tr('Нет данных')}</p>}
                        {block.transactions.slice(0, 10).map((item) => (
                          <div className="transaction-row" key={item.id}>
                            <span>
                              <strong>
                                {item.type === 'reward'
                                  ? tr('Валидатор — победитель')
                                  : tr('Участник блока')}
                              </strong>
                              <small>
                                {participantName(language, item.participant)} ·{' '}
                                {date(item.timestamp, language)}
                              </small>
                              {walletLink(item.wallet, true)}
                            </span>
                            <b>
                              {item.amount > 0 ? `+${money(item.amount, language)} GLC` : '0 GLC'}
                            </b>
                          </div>
                        ))}
                        {block.transactions.length > 10 && (
                          <p className="muted">
                            {tr('Показаны первые 10 участников')} · {tr('Всего')}:{' '}
                            {block.transactions.length}
                          </p>
                        )}
                        {!!block.transactions.length && (
                          <button className="secondary" onClick={() => setParticipantBlock(block)}>
                            <Users size={16} /> {tr('Открыть всех участников')}
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        ))}
        <div className="block-stats">
          <h2>{tr('Статистика')}</h2>
          <div className="metrics">
            <div>
              <strong>{blocks.length}</strong>
              <small>{tr('Найдено блоков')}</small>
            </div>
            <div>
              <strong>{state.blocks.length}</strong>
              <small>{tr('Всего блоков')}</small>
            </div>
          </div>
        </div>
      </section>
      {participantBlock && (
        <div
          className="participants-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="participants-title"
        >
          <section className="participants-panel">
            <header>
              <div>
                <small>
                  {tr('Блок')} #{participantBlock.number}
                </small>
                <h2 id="participants-title">{tr('Все участники')}</h2>
                <p className="muted">
                  {tr('Всего')}: {participantBlock.transactions.length}
                </p>
              </div>
              <button
                className="participants-close"
                aria-label={tr('Закрыть')}
                onClick={() => setParticipantBlock(null)}
              >
                <X size={20} />
              </button>
            </header>
            <div className="participants-table-wrap">
              <table className="participants-table">
                <thead>
                  <tr>
                    <th>{tr('Участник')}</th>
                    <th>{tr('Роль')}</th>
                    <th>{tr('Публичный кошелёк')}</th>
                    <th>{tr('Награда')}</th>
                    <th>{tr('Время')}</th>
                  </tr>
                </thead>
                <tbody>
                  {participantBlock.transactions.map((item) => (
                    <tr className={item.type === 'reward' ? 'winner' : ''} key={item.id}>
                      <td>{participantName(language, item.participant)}</td>
                      <td>
                        {item.type === 'reward'
                          ? tr('Валидатор — победитель')
                          : tr('Участник блока')}
                      </td>
                      <td>{walletLink(item.wallet)}</td>
                      <td>{item.amount > 0 ? `+${money(item.amount, language)} GLC` : '0 GLC'}</td>
                      <td>{date(item.timestamp, language)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
