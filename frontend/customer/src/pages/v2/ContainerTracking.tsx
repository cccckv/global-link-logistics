import { getApiErrorField } from '../../lib/api-error';
import { hasImportSession } from './ocean-tracking/import-session';
import { oceanTrackingApi, type StaffAutoSubscription } from '../../lib/ocean-tracking-api';
import { useTrackingRead } from './ocean-tracking/tracking-ui';
import { SubscriptionWorkspace } from './OceanTracking';
import { trackingAccess } from './ocean-tracking/tracking-access';
import React, { useState, useEffect, useEffectEvent, useCallback, useRef } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import {
  Container,
  Plus,
  Search,
  Anchor,
  Layers,
  DollarSign,
  Edit3,
  Trash2,
  X,
  RotateCcw,
  AlertCircle,
  RefreshCw,
} from 'lucide-react';
import {
  containerV2Api,
  channelV2Api,
  financeV2Api,
  type ContainerMaster,
  type ContainerStatus,
  type CurrencyType,
  type ShippingChannel,
} from '../../lib/v2-api';
import {
  ORIGIN_PORTS,
  DESTINATION_COUNTRIES,
} from '../../lib/logistics-dictionary';

const STATUS_MAP: Record<ContainerStatus, { label: string; color: string }> = {
  LOADING: { label: '装柜配载中', color: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  SAILING: { label: '航运在途中 (SAILING)', color: 'bg-blue-50 text-blue-700 border-blue-200' },
  ARRIVED: { label: '已抵达目的港', color: 'bg-amber-50 text-amber-700 border-amber-200' },
  CUSTOMS: { label: '海关清关中 (CUSTOMS)', color: 'bg-purple-50 text-purple-700 border-purple-200' },
  DISPATCHING: { label: '海外拆箱派送中', color: 'bg-cyan-50 text-cyan-700 border-cyan-200' },
  COMPLETED: { label: '全部完结', color: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
};

const AUTO_SUBSCRIPTION_LABELS = {
  NOT_REGISTERED: '未登记',
  PENDING: '待提交',
  SUBMITTING: '提交中',
  UNKNOWN: '结果待核对',
  REJECTED: '订阅被拒绝',
  CANCELLED: '已取消',
  DETAIL_PENDING: '已订阅，等待本柜详情',
  READY: '已订阅，本柜详情已就绪',
} as const satisfies Record<Exclude<StaffAutoSubscription['status'], 'MISSING_FIELDS'>, string>;

const TRANSPORT_FIELD_LABELS = { carrierCode: '船司代码', billOfLading: '提单号', actualContainerNo: '实际柜号' } as const;

export default function ContainerTracking() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const view = searchParams.get('view') ?? 'containers';
  const action = searchParams.get('action');
  const subscriptionAccess = trackingAccess();
  const canSubscribe = subscriptionAccess?.mode === 'write';
  const urlSearch = searchParams.get('search') || searchParams.get('containerNo') || '';

  const [containers, setContainers] = useState<ContainerMaster[]>([]);
  const readSummaries = useCallback((signal: AbortSignal) => oceanTrackingApi.containerSummaries(containers.map(row => row.id), signal), [containers]);
  const summaries = useTrackingRead(readSummaries, containers.length > 0 && view === 'containers');
  const listRevision = useRef(0);
  const [pageInfo, setPageInfo] = useState({ page: 1, totalPages: 1, total: 0 });
  const [channels, setChannels] = useState<ShippingChannel[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState(urlSearch);
  const [selectedStatus, setSelectedStatus] = useState<string>('ALL');
  const [selectedOriginPort, setSelectedOriginPort] = useState<string>('ALL');
  const [selectedDestPort, setSelectedDestPort] = useState<string>('ALL');
  const [filterMissingBookingFee, setFilterMissingBookingFee] = useState<boolean>(false);
  const [missingBookingFeeCount, setMissingBookingFeeCount] = useState<number>(0);
  const [expandedId, setExpandedId] = useState<string | null>(searchParams.get('containerId'));

  // New container modal
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [containerNo, setContainerNo] = useState('');
  const [containerType, setContainerType] = useState('40HQ');
  const [blNumber, setBlNumber] = useState('');
  const [carrier, setCarrier] = useState('');
  const [vesselVoyage, setVesselVoyage] = useState('');
  const [originPort, setOriginPort] = useState('');
  const [destinationPort, setDestinationPort] = useState('');
  const [bookingChannel, setBookingChannel] = useState('');
  const [customsChannel, setCustomsChannel] = useState('');
  const [clearanceChannel, setClearanceChannel] = useState('');
  const [truckingChannel, setTruckingChannel] = useState('');

  // Edit container modal (修改集装箱/货柜信息)
  const [editingContainer, setEditingContainer] = useState<ContainerMaster | null>(null);
  const [editContainerNo, setEditContainerNo] = useState('');
  const [editContainerType, setEditContainerType] = useState('HQ_40');
  const [editLoadingDate, setEditLoadingDate] = useState('');
  const [editBlNumber, setEditBlNumber] = useState('');
  const [editCarrier, setEditCarrier] = useState('');
  const [editVesselVoyage, setEditVesselVoyage] = useState('');
  const [editSailingDate, setEditSailingDate] = useState('');
  const [editEta, setEditEta] = useState('');
  const [editClearanceDate, setEditClearanceDate] = useState('');
  const [editOriginPort, setEditOriginPort] = useState('');
  const [editDestinationPort, setEditDestinationPort] = useState('');
  const [editBookingChannel, setEditBookingChannel] = useState('');
  const [editCustomsChannel, setEditCustomsChannel] = useState('');
  const [editClearanceChannel, setEditClearanceChannel] = useState('');
  const [editTruckingChannel, setEditTruckingChannel] = useState('');
  const [editTruckPlateNo, setEditTruckPlateNo] = useState('');
  const [editDriverName, setEditDriverName] = useState('');
  const [editDriverPhone, setEditDriverPhone] = useState('');
  const [editTruckingDate, setEditTruckingDate] = useState('');
  const [editDestArrivedDate, setEditDestArrivedDate] = useState('');
  const [editNote, setEditNote] = useState('');

  // Add Fee Modal
  const [feeModalContainerId, setFeeModalContainerId] = useState<string | null>(null);
  const [feeSubject, setFeeSubject] = useState('BOOKING_FEE');
  const [feeAmount, setFeeAmount] = useState(0);
  const [feeCurrency, setFeeCurrency] = useState<CurrencyType>('USD');
  const [feeRate, setFeeRate] = useState(7.2);
  const [feeNote, setFeeNote] = useState('');

  // 当日基准汇率缓存
  const [todayRates, setTodayRates] = useState<{
    usdRate: number;
    phpRate: number;
    date: string;
    source: 'LIVE' | 'CACHE' | 'FALLBACK';
  } | null>(null);

  const getRateForCurrency = (curr: CurrencyType, rates = todayRates) => {
    if (curr === 'USD') return rates?.usdRate ? Number(rates.usdRate) : 7.2000;
    if (curr === 'PHP') {
      const php = rates?.phpRate ? Number(rates.phpRate) : 8.0000;
      return Number((1 / php).toFixed(4));
    }
    return 1.0;
  };

  const openAddFeeModal = (cId: string, initialSubject = 'BOOKING_FEE') => {
    setFeeModalContainerId(cId);
    setFeeSubject(initialSubject);
    setFeeAmount(0);
    setFeeNote('');

    let defaultCurr: CurrencyType = 'USD';
    if (
      initialSubject.includes('THC') ||
      initialSubject.includes('CLEARANCE') ||
      initialSubject.includes('DEST_TRUCKING')
    ) {
      defaultCurr = 'PHP';
    } else if (
      initialSubject === 'PORT_SURCHARGE' ||
      initialSubject === 'CUSTOMS_FEE' ||
      initialSubject === 'TRUCKING_FEE'
    ) {
      defaultCurr = 'CNY';
    } else {
      defaultCurr = 'USD';
    }
    setFeeCurrency(defaultCurr);
    setFeeRate(getRateForCurrency(defaultCurr, todayRates));
  };

  const handleFeeCurrencyChange = (curr: CurrencyType) => {
    setFeeCurrency(curr);
    setFeeRate(getRateForCurrency(curr, todayRates));
  };

  const handleFeeSubjectChange = (subj: string) => {
    setFeeSubject(subj);
    let defaultCurr: CurrencyType = 'USD';
    if (
      subj.includes('THC') ||
      subj.includes('CLEARANCE') ||
      subj.includes('DEST_TRUCKING')
    ) {
      defaultCurr = 'PHP';
    } else if (
      subj === 'PORT_SURCHARGE' ||
      subj === 'CUSTOMS_FEE' ||
      subj === 'TRUCKING_FEE'
    ) {
      defaultCurr = 'CNY';
    } else {
      defaultCurr = 'USD';
    }
    setFeeCurrency(defaultCurr);
    setFeeRate(getRateForCurrency(defaultCurr, todayRates));
  };

  const loadContainers = async (
    overrideSearch?: string,
    overrideStatus?: string,
    overrideOrigin?: string,
    overrideDest?: string,
    overrideMissingFee?: boolean,
    page = 1
  ) => {
    const revision = ++listRevision.current;
    setLoading(true);
    try {
      const q = overrideSearch !== undefined ? overrideSearch : searchQuery;
      const st = overrideStatus !== undefined ? overrideStatus : selectedStatus;
      const org = overrideOrigin !== undefined ? overrideOrigin : selectedOriginPort;
      const dst = overrideDest !== undefined ? overrideDest : selectedDestPort;
      const isMissingFee = overrideMissingFee !== undefined ? overrideMissingFee : filterMissingBookingFee;

      const res = await containerV2Api.list({
        page,
        search: q.trim() || undefined,
        status: st !== 'ALL' ? (st as ContainerStatus) : undefined,
        originPort: org !== 'ALL' ? org : undefined,
        destinationPort: dst !== 'ALL' ? dst : undefined,
        missingBookingFee: isMissingFee ? 'true' : undefined,
      });

      if (revision !== listRevision.current) return;
      if (res.data.success) {
        setPageInfo(res.data.pagination);
        const list: ContainerMaster[] = res.data.data;
        setContainers(list);

        if (res.data.counts?.missingBookingFee !== undefined) {
          setMissingBookingFeeCount(Number(res.data.counts.missingBookingFee) || 0);
        }

        // Auto expand matching container
        if (q.trim() && list.length > 0) {
          const exact = list.find((c) => c.containerNo.toLowerCase() === q.trim().toLowerCase()) || list[0];
          setExpandedId(exact.id);
        }
      }
    } catch {
      if (revision === listRevision.current) toast.error('加载集装箱失败');
    } finally {
      if (revision === listRevision.current) setLoading(false);
    }
  };

  useEffect(() => {
    channelV2Api.list({ isActive: true }).then((res) => {
      if (res.data.success && res.data.data) {
        setChannels(res.data.data);
      }
    });

    financeV2Api
      .getTodayExchangeRates()
      .then((res) => {
        if (res.data?.success && res.data?.data) {
          setTodayRates(res.data.data);
          // 若弹窗尚未打开，预热默认币种的汇率
          setFeeRate(res.data.data.usdRate || 7.2);
        }
      })
      .catch((err) => {
        console.warn('获取当日外汇汇率失败，降级为默认基准汇率:', err);
      });
  }, []);

  const loadUrlSearch = useEffectEvent((search: string) => {
    setSearchQuery(search);
    void loadContainers(search);
  });

  useEffect(() => {
    if (view === 'containers') loadUrlSearch(urlSearch);
  }, [view, urlSearch, searchParams]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (searchQuery.trim()) {
      setSearchParams({ search: searchQuery.trim() });
    } else {
      setSearchParams({});
    }
  };

  const handleClearSearch = () => {
    setSearchQuery('');
    setSelectedStatus('ALL');
    setSelectedOriginPort('ALL');
    setSelectedDestPort('ALL');
    setFilterMissingBookingFee(false);
    setSearchParams({});
    loadContainers('', 'ALL', 'ALL', 'ALL', false);
  };

  const handleOpenCreateModal = () => {
    const defaultBooking = channels.find((c) => c.category === 'FCL_BOOKING' && c.isDefault);
    const defaultCustoms = channels.find((c) => c.category === 'FCL_CUSTOMS' && c.isDefault);
    const defaultClearance = channels.find((c) => c.category === 'FCL_CLEARANCE' && c.isDefault);
    const defaultTrucking = channels.find((c) => c.category === 'FCL_TRUCKING' && c.isDefault);

    setBookingChannel(defaultBooking ? defaultBooking.name : '');
    setCustomsChannel(defaultCustoms ? defaultCustoms.name : '');
    setClearanceChannel(defaultClearance ? defaultClearance.name : '');
    setTruckingChannel(defaultTrucking ? defaultTrucking.name : '');
    setShowCreateModal(true);
  };

  const handleCreateContainer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!containerNo.trim()) return;
    try {
      await containerV2Api.create({
        containerNo: containerNo.trim(),
        containerType,
        blNumber: blNumber.trim() || undefined,
        carrier: carrier.trim() || undefined,
        vesselVoyage: vesselVoyage.trim() || undefined,
        originPort: originPort.trim() || undefined,
        destinationPort: destinationPort.trim() || undefined,
        bookingChannel: bookingChannel.trim() || undefined,
        customsChannel: customsChannel.trim() || undefined,
        clearanceChannel: clearanceChannel.trim() || undefined,
        truckingChannel: truckingChannel.trim() || undefined,
        loadingDate: new Date().toISOString(),
        status: 'LOADING',
      });
      toast.success('集装箱创建成功！');
      setShowCreateModal(false);
      setContainerNo('');
      setBlNumber('');
      setCarrier('');
      setVesselVoyage('');
      setOriginPort('');
      setDestinationPort('');
      setBookingChannel('');
      setCustomsChannel('');
      setClearanceChannel('');
      setTruckingChannel('');
      loadContainers();
    } catch (err) {
      toast.error(getApiErrorField(err, 'error') || '创建失败');
    }
  };

  const handleOpenEdit = (c: ContainerMaster) => {
    setEditingContainer(c);
    setEditContainerNo(c.containerNo || '');
    const normalizedType =
      c.containerType === 'HQ_40'
        ? '40HQ'
        : c.containerType === 'GP_20'
        ? '20GP'
        : c.containerType === 'GP_40'
        ? '40GP'
        : c.containerType === 'HQ_45'
        ? '45HQ'
        : c.containerType || '';
    setEditContainerType(normalizedType);
    setEditLoadingDate(c.loadingDate ? new Date(c.loadingDate).toISOString().slice(0, 10) : '');
    setEditBlNumber(c.blNumber || '');
    setEditCarrier(c.carrier || '');
    setEditVesselVoyage(c.vesselVoyage || '');
    setEditSailingDate(c.sailingDate ? new Date(c.sailingDate).toISOString().slice(0, 10) : '');
    setEditEta(c.eta ? new Date(c.eta).toISOString().slice(0, 10) : '');
    setEditClearanceDate(c.clearanceDate ? new Date(c.clearanceDate).toISOString().slice(0, 10) : '');
    setEditOriginPort(c.originPort || '');
    setEditDestinationPort(c.destinationPort || '');
    setEditBookingChannel(c.bookingChannel || '');
    setEditCustomsChannel(c.customsChannel || '');
    setEditClearanceChannel(c.clearanceChannel || '');
    setEditTruckingChannel(c.truckingChannel || '');
    setEditTruckPlateNo(c.truckPlateNo || '');
    setEditDriverName(c.driverName || '');
    setEditDriverPhone(c.driverPhone || '');
    setEditTruckingDate(c.truckingDate ? new Date(c.truckingDate).toISOString().slice(0, 10) : '');
    setEditDestArrivedDate(c.destArrivedDate ? new Date(c.destArrivedDate).toISOString().slice(0, 10) : '');
    setEditNote(c.note || '');
  };

  const handleUpdateContainer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingContainer) return;
    if (!editContainerNo.trim()) {
      toast.error('集装箱柜号不能为空');
      return;
    }
    try {
      await containerV2Api.update(editingContainer.id, {
        containerNo: editContainerNo.trim(),
        containerType: editContainerType,
        loadingDate: editLoadingDate ? new Date(editLoadingDate).toISOString() : undefined,
        blNumber: editBlNumber.trim() || undefined,
        carrier: editCarrier.trim() || undefined,
        vesselVoyage: editVesselVoyage.trim() || undefined,
        sailingDate: editSailingDate ? new Date(editSailingDate).toISOString() : undefined,
        eta: editEta ? new Date(editEta).toISOString() : undefined,
        clearanceDate: editClearanceDate ? new Date(editClearanceDate).toISOString() : undefined,
        originPort: editOriginPort || undefined,
        destinationPort: editDestinationPort || undefined,
        bookingChannel: editBookingChannel.trim() || undefined,
        customsChannel: editCustomsChannel.trim() || undefined,
        clearanceChannel: editClearanceChannel.trim() || undefined,
        truckingChannel: editTruckingChannel.trim() || undefined,
        truckPlateNo: editTruckPlateNo.trim() || undefined,
        driverName: editDriverName.trim() || undefined,
        driverPhone: editDriverPhone.trim() || undefined,
        truckingDate: editTruckingDate ? new Date(editTruckingDate).toISOString() : undefined,
        destArrivedDate: editDestArrivedDate ? new Date(editDestArrivedDate).toISOString() : undefined,
        note: editNote.trim() || undefined,
      });
      toast.success('集装箱货柜信息已成功修改！');
      setEditingContainer(null);
      loadContainers();
    } catch (err) {
      toast.error(getApiErrorField(err, 'error') || '更新失败');
    }
  };

  const handleDeleteContainer = async (c: ContainerMaster) => {
    const stuffedCount = c.waybills?.length || 0;
    const confirmMsg =
      stuffedCount > 0
        ? `⚠️ 确定要删除集装箱货柜【${c.containerNo}】吗？\n\n该货柜内当前装载了 ${stuffedCount} 票拼箱散货，删除后这些散货将自动解绑并恢复为「已入库待装柜」状态，不会丢失数据。`
        : `确定要删除集装箱货柜【${c.containerNo}】吗？此操作不可恢复。`;

    if (!window.confirm(confirmMsg)) return;

    try {
      await containerV2Api.delete(c.id);
      toast.success(`集装箱【${c.containerNo}】已成功删除`);
      if (editingContainer?.id === c.id) {
        setEditingContainer(null);
      }
      loadContainers();
    } catch (err) {
      toast.error(getApiErrorField(err, 'error') || '删除失败');
    }
  };

  const handleStatusChange = async (cId: string, status: ContainerStatus) => {
    // 拦截校验：如果切换为全部完结 (COMPLETED)，先检查该货柜是否所有订单都是 DELIVERED (已签收完结)
    if (status === 'COMPLETED') {
      const targetCont = containers.find((c) => c.id === cId);
      if (targetCont && targetCont.waybills && targetCont.waybills.length > 0) {
        const unfinished = targetCont.waybills.filter((w) => w.status !== 'DELIVERED');
        if (unfinished.length > 0) {
          const sampleList = unfinished.slice(0, 3).map((w) => w.waybillNo).join('、');
          const extra = unfinished.length > 3 ? ` 等共 ${unfinished.length} 票` : '';
          toast.error(
            `无法将货柜修改为全部完结：柜内仍有 ${unfinished.length} 票运单未签收完结（${sampleList}${extra}），必须等待所有运单签收完结后方可修改！`,
            { duration: 6000 }
          );
          return;
        }
      }
    }

    try {
      await containerV2Api.update(cId, { status });
      toast.success('集装箱状态与名下散货已同步更新');
      loadContainers();
    } catch (err) {
      toast.error(getApiErrorField(err, 'error') || '更新状态失败');
    }
  };

  const handleAddContainerFee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!feeModalContainerId || feeAmount <= 0) return;
    try {
      await containerV2Api.addFee(feeModalContainerId, {
        feeSubject,
        amount: feeAmount,
        currency: feeCurrency,
        exchangeRate: feeCurrency === 'CNY' ? 1.0 : feeRate,
        note: feeNote,
      });
      toast.success('整柜干线费用添加成功！');
      setFeeModalContainerId(null);
      setFeeAmount(0);
      setFeeNote('');
      loadContainers();
    } catch {
      toast.error('添加费用失败');
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 py-8 space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">集装箱跟踪</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canSubscribe && <>
            <button className="rounded-xl border bg-white px-4 py-2.5 text-xs font-bold" onClick={() => setSearchParams({view: 'subscriptions', action: 'create'})}>新增订阅</button>
            <button className="rounded-xl border bg-white px-4 py-2.5 text-xs font-bold" onClick={() => setSearchParams({view: 'subscriptions', action: 'import'})}>{hasImportSession(subscriptionAccess.storageKey) ? '恢复批量导入' : '批量导入'}</button>
          </>}
          <button
            onClick={handleOpenCreateModal}
            className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold shadow-md shadow-indigo-600/20 flex items-center gap-1.5 transition-all self-start md:self-auto"
          >
            <Plus className="w-4 h-4" />
            新建集装箱 (货柜)
          </button>
        </div>
      </div>

      <nav aria-label="集装箱工作区" className="flex gap-2 border-b border-slate-200">
        {([['containers', '货柜列表'], ['subscriptions', '全部订阅'], ['unlinked', '待关联订阅']] as const).map(([key, label]) => (
          <button key={key} type="button" aria-current={view === key ? 'page' : undefined}
            className={`border-b-2 px-4 py-2 text-sm font-semibold ${view === key ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-600'}`}
            onClick={() => setSearchParams({view: key})}>{label}</button>
        ))}
      </nav>
      {view === 'subscriptions' || view === 'unlinked' ? (
        <SubscriptionWorkspace key={location.key} unlinked={view === 'unlinked'}
          initialPanel={action === 'create' || action === 'import' ? action : null} initialId={searchParams.get('subscriptionId')} />
      ) : <>
      {/* Search & Filter Toolbar */}
      <div className="bg-white rounded-2xl p-5 shadow-sm border border-slate-200 space-y-4">
        <form onSubmit={handleSearchSubmit} className="flex flex-col md:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="搜索集装箱柜号 (如 TGBU5218902)、海运提单号 (B/L)、船名航次、船司 (如 万海/WAN HAI)..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-10 pr-10 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent font-medium text-slate-900"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setSearchParams({});
                  loadContainers('', selectedStatus, selectedOriginPort, selectedDestPort);
                }}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1 text-xs"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedStatus}
              onChange={(e) => {
                const val = e.target.value;
                setSelectedStatus(val);
                loadContainers(searchQuery, val, selectedOriginPort, selectedDestPort);
              }}
              className="px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 focus:bg-white"
            >
              <option value="ALL">全部状态</option>
              <option value="LOADING">装柜配载中 (LOADING)</option>
              <option value="SAILING">航运在途中 (SAILING)</option>
              <option value="ARRIVED">已到目的港 (ARRIVED)</option>
              <option value="CUSTOMS">海关清关中 (CUSTOMS)</option>
              <option value="DISPATCHING">海外拆派中 (DISPATCHING)</option>
              <option value="COMPLETED">全部完结 (COMPLETED)</option>
            </select>

            <select
              value={selectedOriginPort}
              onChange={(e) => {
                const val = e.target.value;
                setSelectedOriginPort(val);
                loadContainers(searchQuery, selectedStatus, val, selectedDestPort);
              }}
              className="px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 focus:bg-white"
            >
              <option value="ALL">全部起运港</option>
              {ORIGIN_PORTS.map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>

            <select
              value={selectedDestPort}
              onChange={(e) => {
                const val = e.target.value;
                setSelectedDestPort(val);
                loadContainers(searchQuery, selectedStatus, selectedOriginPort, val);
              }}
              className="px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 focus:bg-white"
            >
              <option value="ALL">全部目的港</option>
              {DESTINATION_COUNTRIES.flatMap((c) => c.ports).map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>

            {/* 方案 A: 待录订舱海运费 (BOOKING FEE) 快捷药丸 */}
            <button
              type="button"
              onClick={() => {
                const next = !filterMissingBookingFee;
                setFilterMissingBookingFee(next);
                loadContainers(searchQuery, selectedStatus, selectedOriginPort, selectedDestPort, next);
              }}
              className={`px-3 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 border shadow-xs ${
                filterMissingBookingFee
                  ? 'bg-amber-500 text-white border-amber-600 ring-2 ring-amber-400/50 shadow-amber-500/20'
                  : 'bg-white hover:bg-amber-50 text-slate-700 hover:text-amber-800 border-slate-200 hover:border-amber-300'
              }`}
              title="一键筛选未录入订舱海运费 (BOOKING FEE) 的集装箱货柜"
            >
              <AlertCircle className={`w-3.5 h-3.5 ${filterMissingBookingFee ? 'text-white' : 'text-amber-500'}`} />
              <span>待录订舱海运费</span>
              <span
                className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono font-bold ${
                  filterMissingBookingFee
                    ? 'bg-white/25 text-white'
                    : missingBookingFeeCount > 0
                    ? 'bg-amber-100 text-amber-800'
                    : 'bg-slate-100 text-slate-500'
                }`}
              >
                {missingBookingFeeCount}
              </span>
            </button>

            <button
              type="submit"
              className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold shadow-sm transition-all flex items-center gap-1.5"
            >
              <Search className="w-3.5 h-3.5" />
              搜索
            </button>

            {(searchQuery || selectedStatus !== 'ALL' || selectedOriginPort !== 'ALL' || selectedDestPort !== 'ALL' || filterMissingBookingFee) && (
              <button
                type="button"
                onClick={handleClearSearch}
                className="px-3 py-2.5 text-xs text-slate-500 hover:text-slate-800 font-semibold flex items-center gap-1"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                重置
              </button>
            )}
          </div>
        </form>

        {/* Active Filter Badges */}
        {(searchQuery || selectedStatus !== 'ALL' || selectedOriginPort !== 'ALL' || selectedDestPort !== 'ALL' || filterMissingBookingFee) && (
          <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100 text-xs text-slate-600">
            <span className="text-slate-400 font-medium">当前筛选:</span>
            {searchQuery && (
              <span className="px-2.5 py-1 bg-indigo-50 text-indigo-700 rounded-lg font-mono font-bold flex items-center gap-1.5">
                柜号/关键词: {searchQuery}
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSearchParams({});
                    loadContainers('', selectedStatus, selectedOriginPort, selectedDestPort);
                  }}
                  className="text-indigo-400 hover:text-red-500 font-normal"
                >
                  ×
                </button>
              </span>
            )}
            {selectedStatus !== 'ALL' && (
              <span className="px-2.5 py-1 bg-blue-50 text-blue-700 rounded-lg font-semibold flex items-center gap-1.5">
                状态: {STATUS_MAP[selectedStatus as ContainerStatus]?.label || selectedStatus}
                <button
                  type="button"
                  onClick={() => {
                    setSelectedStatus('ALL');
                    loadContainers(searchQuery, 'ALL', selectedOriginPort, selectedDestPort);
                  }}
                  className="text-blue-400 hover:text-red-500 font-normal"
                >
                  ×
                </button>
              </span>
            )}
            {selectedOriginPort !== 'ALL' && (
              <span className="px-2.5 py-1 bg-slate-100 text-slate-700 rounded-lg font-semibold">
                起运港: {selectedOriginPort}
              </span>
            )}
            {selectedDestPort !== 'ALL' && (
              <span className="px-2.5 py-1 bg-slate-100 text-slate-700 rounded-lg font-semibold">
                目的港: {selectedDestPort}
              </span>
            )}
            {filterMissingBookingFee && (
              <span className="px-2.5 py-1 bg-amber-50 text-amber-800 rounded-lg font-semibold flex items-center gap-1.5 border border-amber-200">
                <AlertCircle className="w-3.5 h-3.5 text-amber-600" />
                仅看待录订舱海运费 (BOOKING FEE)
                <button
                  type="button"
                  onClick={() => {
                    setFilterMissingBookingFee(false);
                    loadContainers(searchQuery, selectedStatus, selectedOriginPort, selectedDestPort, false);
                  }}
                  className="text-amber-500 hover:text-red-500 font-normal"
                >
                  ×
                </button>
              </span>
            )}
            <span className="ml-auto text-slate-500 font-medium">
              共筛选出 <strong className="text-indigo-700 font-bold">{pageInfo.total}</strong> 个集装箱货柜
            </span>
          </div>
        )}
      </div>

      {/* Container List */}
      <div className="space-y-4">
        {loading ? (
          <div className="py-12 text-center text-slate-400">正在加载集装箱数据...</div>
        ) : containers.length === 0 ? (
          <div className="p-12 text-center text-slate-400 bg-white rounded-2xl border border-slate-200">
            <p>{urlSearch || selectedStatus !== 'ALL' || selectedOriginPort !== 'ALL' || selectedDestPort !== 'ALL' || filterMissingBookingFee
              ? '没有符合筛选条件的货柜。' : '暂无集装箱数据。已导入的海运订阅可在「全部订阅」查看。'}</p>
            <button type="button" className="mt-3 font-semibold text-indigo-700 hover:underline"
              onClick={() => setSearchParams({view: 'subscriptions'})}>查看全部订阅</button>
          </div>
        ) : (
          containers.map((container) => {
            const isExpanded = expandedId === container.id;
            const summary = summaries.data?.get(container.id);
            const autoSubscription = summary?.autoSubscription;
            const latestOceanEvent = autoSubscription?.status === 'READY' ? autoSubscription.latest ?? summary?.latest ?? null : summary?.latest ?? null;
            const st = STATUS_MAP[container.status] || STATUS_MAP.LOADING;
            const stuffedCount = container.waybills?.length || 0;
            const totalVol = container.waybills?.reduce((s, w) => s + Number(w.totalPayableCbm || 0), 0) || 0;
            const totalPieces = container.waybills?.reduce((s, w) => s + w.totalPieces, 0) || 0;
            const hasBookingFee = container.fees?.some(
              (f) => f.feeSubject === 'BOOKING_FEE' && Number(f.amount) > 0
            );

            return (
              <div
                key={container.id}
                className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden transition-all hover:border-indigo-300"
              >
                {/* Main Row */}
                <div className="p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
                  {/* Container ID & Route */}
                  <div className="flex items-start gap-4">
                    <div className="p-3.5 bg-indigo-50 text-indigo-700 rounded-2xl">
                      <Container className="w-7 h-7" />
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2.5">
                        <h2 className="text-xl font-bold font-mono text-slate-900">
                          {container.containerNo}
                        </h2>
                        <span className="px-2.5 py-0.5 bg-slate-100 text-slate-700 rounded text-xs font-mono font-bold">
                          {container.containerType || '--'}
                        </span>
                        <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold border ${st.color}`}>
                          {st.label}
                        </span>
                        {!hasBookingFee && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openAddFeeModal(container.id, 'BOOKING_FEE');
                            }}
                            className="px-2 py-0.5 bg-amber-50 hover:bg-amber-100 text-amber-700 border border-amber-300 rounded-full text-[10px] font-bold flex items-center gap-1 transition-colors shadow-xs"
                            title="该货柜尚未录入海运订舱成本 (BOOKING FEE)，点击快捷录入"
                          >
                            <AlertCircle className="w-3 h-3 text-amber-600" />
                            待录订舱费
                          </button>
                        )}
                      </div>
                      <p className="mt-2 text-sm text-slate-700">
                        <span className="font-semibold">海运动态 · </span>
                        {latestOceanEvent ? <>{latestOceanEvent.status} {latestOceanEvent.location} <time className="text-xs text-slate-500">{latestOceanEvent.time}</time></>
                          : summary ? (summary.hasSubscription || autoSubscription?.status === 'READY' || autoSubscription?.status === 'DETAIL_PENDING' ? '等待本柜动态' : '暂无动态') : summaries.error ? '读取失败' : '读取中…'}
                      </p>
                      {autoSubscription && (
                        <p className="mt-1 text-xs text-slate-700">
                          <span className="font-semibold">自动订阅 · </span>
                          {autoSubscription.status === 'MISSING_FIELDS'
                            ? `本次运输缺少${autoSubscription.missingFields.map(field => TRANSPORT_FIELD_LABELS[field]).join('、')}`
                            : AUTO_SUBSCRIPTION_LABELS[autoSubscription.status]}
                        </p>
                      )}
                      <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500 mt-2">
                        <span className="flex items-center gap-1 font-medium text-slate-800">
                          <Anchor className="w-3.5 h-3.5 text-blue-600" />
                          {container.originPort || '起运港'} ➔ {container.destinationPort || '目的港'}
                        </span>
                        {container.blNumber && (
                          <span>提单号: <strong className="font-mono text-slate-800">{container.blNumber}</strong></span>
                        )}
                        <span>船司/航次: {container.carrier || '-'} / {container.vesselVoyage || '-'}</span>
                        <span>装柜日: {container.loadingDate ? new Date(container.loadingDate).toISOString().slice(0, 10) : '-'}</span>
                        <span>{container.actualArrivalDate ? '实际到港 ATA' : '预计到港 ETA'}: {container.actualArrivalDate || container.eta
                          ? new Date((container.actualArrivalDate || container.eta)!).toISOString().slice(0, 10)
                          : '-'}</span>
                      </div>
                    </div>
                  </div>

                  {/* Summary & Actions */}
                  <div className="flex flex-wrap items-center justify-start gap-3 lg:justify-end">
                    {/* Metrics */}
                    <div className="text-right">
                      <span className="text-[11px] text-slate-400 block">装载散货</span>
                      <p className="text-sm font-bold text-slate-900 font-mono">
                        {stuffedCount} 票 / {totalPieces} 件 ({totalVol.toFixed(3)} m³)
                      </p>
                    </div>

                    {/* Status quick select */}
                    <select
                      value={container.status}
                      onChange={(e) => handleStatusChange(container.id, e.target.value as ContainerStatus)}
                      className="px-3 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-xs font-semibold text-slate-800 focus:bg-white"
                    >
                      <option value="LOADING">装柜配载中</option>
                      <option value="SAILING">航运在途中</option>
                      <option value="ARRIVED">已到目的港</option>
                      <option value="CUSTOMS">海关清关中</option>
                      <option value="DISPATCHING">海外拆箱派送</option>
                      <option value="COMPLETED">全部完结</option>
                    </select>

                    <button
                      onClick={() => handleOpenEdit(container)}
                      className="px-3 py-1.5 bg-blue-50 text-blue-700 hover:bg-blue-100 rounded-lg text-xs font-bold transition-colors flex items-center gap-1 shadow-sm"
                      title="修改货柜号、柜型、港口、提单号、船讯与各段渠道信息"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      修改货柜信息
                    </button>

                    <button
                      onClick={() => openAddFeeModal(container.id, feeSubject)}
                      className="px-3 py-1.5 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 rounded-lg text-xs font-bold transition-colors"
                    >
                      + 录入整柜成本
                    </button>

                    <button
                      onClick={() => handleDeleteContainer(container)}
                      className="p-2 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-xl transition-colors"
                      title="删除此货柜"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>

                    <button type="button" onClick={() => setExpandedId(isExpanded ? null : container.id)} aria-expanded={isExpanded}
                      className="rounded-lg px-2 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-50">{isExpanded ? '收起详情' : '查看详情'}</button>

                  </div>
                </div>

                {/* Expanded Details: Stuffed Waybills & Full Cost Chain */}
                {isExpanded && (
                  <div className="border-t border-slate-100 bg-slate-50/50 p-6 space-y-6">
                    <SubscriptionWorkspace onContainerChange={summaries.refresh} container={{ id: container.id, number: container.containerNo, blNumber: container.blNumber ?? '',
                      carrier: container.carrier ?? '', vesselVoyage: container.vesselVoyage ?? '', originPort: container.originPort ?? '', destinationPort: container.destinationPort ?? '', status: container.status }} />
                    {/* Stuffed Waybill Table */}
                    <div className="space-y-3">
                      <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                        <Layers className="w-4 h-4 text-indigo-600" />
                        关联订单 ({stuffedCount})
                      </h3>

                      {stuffedCount === 0 ? (
                        <p className="text-xs text-slate-400 py-4 bg-white rounded-xl text-center border border-dashed border-slate-200">
                          此柜暂未关联订单。
                        </p>
                      ) : (
                        <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
                          <table className="w-full text-left text-xs">
                            <thead>
                              <tr className="bg-slate-50 text-slate-600 border-b border-slate-200 font-semibold">
                                <th className="py-2.5 px-3">运单号</th>
                                <th className="py-2.5 px-3">客户唛头</th>
                                <th className="py-2.5 px-3 text-center">件数</th>
                                <th className="py-2.5 px-3 text-right">核算体积</th>
                                <th className="py-2.5 px-3 text-right">应收金额 (¥)</th>
                                <th className="py-2.5 px-3 text-center">状态</th>
                                <th className="py-2.5 px-3 text-center">查看</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {(container.waybills || []).map((wb) => (
                                <tr key={wb.id} className="hover:bg-slate-50/80">
                                  <td className="py-2.5 px-3 font-mono font-bold text-blue-900">{wb.waybillNo}</td>
                                  <td className="py-2.5 px-3 font-bold text-slate-800">{wb.userMark}</td>
                                  <td className="py-2.5 px-3 text-center font-bold">{wb.totalPieces || 0}</td>
                                  <td className="py-2.5 px-3 text-right font-mono font-bold text-indigo-700">
                                    {Number(wb.totalPayableCbm || 0).toFixed(4)} m³
                                  </td>
                                  <td className="py-2.5 px-3 text-right font-mono font-bold text-emerald-700">
                                    ¥ {Number(wb.receivableAmount || 0).toFixed(2)}
                                  </td>
                                  <td className="py-2.5 px-3 text-center">
                                    <span className="px-2 py-0.5 bg-slate-100 text-slate-700 rounded text-[10px]">
                                      {wb.status}
                                    </span>
                                  </td>
                                  <td className="py-2.5 px-3 text-center">
                                    <button
                                      onClick={() => navigate(`/v2/waybills/${wb.id}`)}
                                      className="text-blue-600 hover:underline font-semibold"
                                    >
                                      详情
                                    </button>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>

                    {/* Full Cost Chain */}
                    <div className="space-y-3">
                      <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                        <DollarSign className="w-4 h-4 text-emerald-600" />
                        整柜全链路干线成本明细 (订舱/港杂/清关/THC/拖车)
                      </h3>

                      {container.fees && container.fees.length > 0 ? (
                        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
                          {(container.fees || []).map((f) => (
                            <div
                              key={f.id}
                              className="p-3 bg-white border border-slate-200 rounded-xl space-y-1"
                            >
                              <span className="text-[10px] font-bold text-slate-500 uppercase block">
                                {f.feeSubject}
                              </span>
                              <p className="text-sm font-bold font-mono text-slate-900">
                                {f.currency} {Number(f.amount).toFixed(2)}
                              </p>
                              <span className="text-[10px] text-slate-400 block font-mono">
                                折合: ¥ {Number(f.amountInCny || f.amount).toFixed(2)}
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-xs text-slate-400 italic">
                          尚未录入干线成本，点击上方“+ 录入整柜成本”进行记录。
                        </p>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {pageInfo.totalPages > 1 && <nav aria-label="货柜分页" className="flex items-center justify-end gap-4 text-sm">
        <button disabled={loading || pageInfo.page <= 1} onClick={() => loadContainers(undefined, undefined, undefined, undefined, undefined, pageInfo.page - 1)}>上一页</button>
        <span>第 {pageInfo.page} / {pageInfo.totalPages} 页 · 共 {pageInfo.total} 柜</span>
        <button disabled={loading || pageInfo.page >= pageInfo.totalPages} onClick={() => loadContainers(undefined, undefined, undefined, undefined, undefined, pageInfo.page + 1)}>下一页</button>
      </nav>}
      </>}

      {/* New Container Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateContainer}
            className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl"
          >
            <h3 className="text-base font-bold text-slate-900">新建集装箱 (货柜主数据)</h3>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  集装箱柜号 <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  placeholder="如 MILU6019768 / 广62柜"
                  value={containerNo}
                  onChange={(e) => setContainerNo(e.target.value)}
                  required
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-bold"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  柜型
                </label>
                <select
                  value={containerType}
                  onChange={(e) => setContainerType(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs"
                >
                  <option value="40HQ">40HQ 高柜 (常用)</option>
                  <option value="20GP">20GP 小柜</option>
                  <option value="40GP">40GP 普柜</option>
                  <option value="45HQ">45HQ 超高柜</option>
                  <option value="20OT">20OT 开顶柜</option>
                  <option value="40OT">40OT 开顶柜</option>
                  <option value="20FR">20FR 框架柜</option>
                  <option value="40FR">40FR 框架柜</option>
                  <option value="20RF">20RF 冷藏柜</option>
                  <option value="40RF">40RF 冷藏柜</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  海运提单号 (B/L)
                </label>
                <input
                  type="text"
                  placeholder="如 MCLPXMN082208"
                  value={blNumber}
                  onChange={(e) => setBlNumber(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  船公司
                </label>
                <input
                  type="text"
                  placeholder="如 万海航运, 中远海运"
                  value={carrier}
                  onChange={(e) => setCarrier(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  起运港口
                </label>
                <select
                  value={originPort}
                  onChange={(e) => setOriginPort(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium"
                >
                  <option value="">-- 请选择起运港 --</option>
                  {ORIGIN_PORTS.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                  {originPort && !ORIGIN_PORTS.includes(originPort) && (
                    <option value={originPort}>{originPort} (自定义)</option>
                  )}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  清关目的港
                </label>
                <select
                  value={destinationPort}
                  onChange={(e) => setDestinationPort(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium"
                >
                  <option value="">-- 请选择清关目的港 --</option>
                  {DESTINATION_COUNTRIES.map((c) => (
                    <optgroup key={c.name} label={`${c.name} (${c.enName})`}>
                      {c.ports.map((port) => (
                        <option key={port} value={port}>
                          {port}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                  {destinationPort && !DESTINATION_COUNTRIES.some((c) => c.ports.includes(destinationPort)) && (
                    <option value={destinationPort}>{destinationPort} (自定义)</option>
                  )}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  订舱服务商 / 渠道
                </label>
                <select
                  value={bookingChannel}
                  onChange={(e) => setBookingChannel(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium focus:ring-2 focus:ring-blue-500"
                >
                  <option value="">-- 请选择订舱渠道 --</option>
                  {channels
                    .filter((c) => c.category === 'FCL_BOOKING')
                    .map((ch) => (
                      <option key={ch.id} value={ch.name}>
                        {ch.name} {ch.code ? `(${ch.code})` : ''} {ch.isDefault ? '⭐ [默认]' : ''}
                      </option>
                    ))}
                  {bookingChannel && !channels.some((c) => c.name === bookingChannel) && (
                    <option value={bookingChannel}>{bookingChannel} (自定义)</option>
                  )}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  国内报关渠道
                </label>
                <select
                  value={customsChannel}
                  onChange={(e) => setCustomsChannel(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium focus:ring-2 focus:ring-blue-500"
                >
                  <option value="">-- 请选择国内报关行 --</option>
                  {channels
                    .filter((c) => c.category === 'FCL_CUSTOMS')
                    .map((ch) => (
                      <option key={ch.id} value={ch.name}>
                        {ch.name} {ch.code ? `(${ch.code})` : ''} {ch.isDefault ? '⭐ [默认]' : ''}
                      </option>
                    ))}
                  {customsChannel && !channels.some((c) => c.name === customsChannel) && (
                    <option value={customsChannel}>{customsChannel} (自定义)</option>
                  )}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  目的港清关渠道
                </label>
                <select
                  value={clearanceChannel}
                  onChange={(e) => setClearanceChannel(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium focus:ring-2 focus:ring-blue-500"
                >
                  <option value="">-- 请选择目的港清关代理 --</option>
                  {channels
                    .filter((c) => c.category === 'FCL_CLEARANCE')
                    .map((ch) => (
                      <option key={ch.id} value={ch.name}>
                        {ch.name} {ch.code ? `(${ch.code})` : ''} {ch.isDefault ? '⭐ [默认]' : ''}
                      </option>
                    ))}
                  {clearanceChannel && !channels.some((c) => c.name === clearanceChannel) && (
                    <option value={clearanceChannel}>{clearanceChannel} (自定义)</option>
                  )}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  目的港拖车渠道
                </label>
                <select
                  value={truckingChannel}
                  onChange={(e) => setTruckingChannel(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium focus:ring-2 focus:ring-blue-500"
                >
                  <option value="">-- 请选择港口内陆车队 --</option>
                  {channels
                    .filter((c) => c.category === 'FCL_TRUCKING')
                    .map((ch) => (
                      <option key={ch.id} value={ch.name}>
                        {ch.name} {ch.code ? `(${ch.code})` : ''} {ch.isDefault ? '⭐ [默认]' : ''}
                      </option>
                    ))}
                  {truckingChannel && !channels.some((c) => c.name === truckingChannel) && (
                    <option value={truckingChannel}>{truckingChannel} (自定义)</option>
                  )}
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-3 pt-4 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="px-4 py-2 text-slate-600 text-xs font-semibold"
              >
                取消
              </button>
              <button
                type="submit"
                className="px-5 py-2 bg-indigo-600 text-white rounded-lg text-xs font-bold"
              >
                确认创建
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Add Container Fee Modal */}
      {feeModalContainerId && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleAddContainerFee}
            className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl"
          >
            <h3 className="text-base font-bold text-slate-900">录入整柜干线全链路成本</h3>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                费用科目
              </label>
              <select
                value={feeSubject}
                onChange={(e) => handleFeeSubjectChange(e.target.value)}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-bold"
              >
                <option value="BOOKING_FEE">订舱海运费 (BOOKING_FEE)</option>
                <option value="PORT_SURCHARGE">港杂费 (PORT_SURCHARGE)</option>
                <option value="TRUCKING_FEE">头程拖车费 (TRUCKING_FEE)</option>
                <option value="CUSTOMS_FEE">国内报关费 (CUSTOMS_FEE)</option>
                <option value="CLEARANCE_FEE">目的港清关费 (CLEARANCE_FEE)</option>
                <option value="THC_OVERSTAY_FEE">目的港 THC超期/堆箱费 (THC_OVERSTAY_FEE)</option>
                <option value="DEST_TRUCKING_FEE">目的港送柜拖车费 (DEST_TRUCKING_FEE)</option>
                <option value="OTHER_FEE">其他杂项 (OTHER_FEE)</option>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  金额
                </label>
                <input
                  type="number"
                  step="0.01"
                  placeholder="如 235"
                  value={feeAmount || ''}
                  onChange={(e) => setFeeAmount(Number(e.target.value))}
                  required
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-bold"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  币种
                </label>
                <select
                  value={feeCurrency}
                  onChange={(e) => handleFeeCurrencyChange(e.target.value as CurrencyType)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-bold"
                >
                  <option value="USD">$ USD 美元</option>
                  <option value="PHP">₱ PHP 比索</option>
                  <option value="CNY">¥ CNY 人民币</option>
                </select>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-semibold text-slate-700">
                  折算人民币汇率 (1 {feeCurrency} = ¥)
                </label>
                {todayRates && feeCurrency !== 'CNY' && (
                  <button
                    type="button"
                    onClick={() => setFeeRate(getRateForCurrency(feeCurrency, todayRates))}
                    className="text-[11px] text-indigo-600 hover:text-indigo-800 flex items-center gap-1 font-medium cursor-pointer"
                    title="重新获取并套用今日基准折算汇率"
                  >
                    <RefreshCw className="w-3 h-3" /> 重置当日汇率
                  </button>
                )}
              </div>
              <input
                type="number"
                step="0.0001"
                value={feeRate}
                onChange={(e) => setFeeRate(Number(e.target.value))}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-mono"
              />
              {todayRates && (
                <div className="flex items-center justify-between text-[11px] text-slate-500 mt-1">
                  <span>
                    💡 引用: 当日基准汇率 ({todayRates.date} {todayRates.source === 'LIVE' ? '实时接口' : todayRates.source === 'CACHE' ? '今日缓存' : '保底系统值'})
                  </span>
                  {feeAmount > 0 && (
                    <span className="text-emerald-700 font-bold font-mono">
                      折合: ¥{(feeAmount * (feeCurrency === 'CNY' ? 1.0 : feeRate)).toFixed(2)}
                    </span>
                  )}
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                备注说明
              </label>
              <input
                type="text"
                placeholder="如 7859.2 比索码头滞箱费"
                value={feeNote}
                onChange={(e) => setFeeNote(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs"
              />
            </div>

            <div className="flex justify-end gap-3 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setFeeModalContainerId(null)}
                className="px-4 py-2 text-slate-600 text-xs font-semibold"
              >
                取消
              </button>
              <button
                type="submit"
                className="px-5 py-2 bg-emerald-600 text-white rounded-lg text-xs font-bold"
              >
                确认记录成本
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ========================================================= */}
      {/* ✏️ 修改集装箱 / 货柜全量信息维护模态框 */}
      {/* ========================================================= */}
      {editingContainer && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <form
            onSubmit={handleUpdateContainer}
            className="bg-white rounded-2xl max-w-2xl w-full p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b pb-3 sticky top-0 bg-white z-10">
              <div>
                <span className="px-2.5 py-0.5 bg-blue-100 text-blue-800 rounded text-xs font-bold">
                  货柜主数据与干线维护
                </span>
                <h3 className="text-base font-bold text-slate-900 mt-1 flex items-center gap-2">
                  <Container className="w-5 h-5 text-blue-600" />
                  修改货柜信息 ({editingContainer.containerNo})
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingContainer(null)}
                className="text-slate-400 hover:text-slate-700 text-xl font-bold p-1"
              >
                ✕
              </button>
            </div>

            <div className="space-y-4 pt-1">
              {/* 1. 基础货柜信息 */}
              <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200/80 space-y-3">
                <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5 border-b border-slate-200/60 pb-1.5">
                  <Container className="w-3.5 h-3.5 text-indigo-600" />
                  1. 集装箱基础主数据
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      集装箱柜号 <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      placeholder="如 MILU6019768 / 广62柜"
                      value={editContainerNo}
                      onChange={(e) => setEditContainerNo(e.target.value)}
                      required
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-bold font-mono text-slate-900 focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      柜型规格
                    </label>
                    <select
                      value={editContainerType}
                      onChange={(e) => setEditContainerType(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-800 focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="40HQ">40HQ 高柜 (常用)</option>
                      <option value="20GP">20GP 小柜</option>
                      <option value="40GP">40GP 普柜</option>
                      <option value="45HQ">45HQ 超高柜</option>
                      <option value="20OT">20OT 开顶柜</option>
                      <option value="40OT">40OT 开顶柜</option>
                      <option value="20FR">20FR 框架柜</option>
                      <option value="40FR">40FR 框架柜</option>
                      <option value="20RF">20RF 冷藏柜</option>
                      <option value="40RF">40RF 冷藏柜</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      装柜日期
                    </label>
                    <input
                      type="date"
                      value={editLoadingDate}
                      onChange={(e) => setEditLoadingDate(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-800 focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                </div>
              </div>

              {/* 2. 航线与港口 */}
              <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200/80 space-y-3">
                <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5 border-b border-slate-200/60 pb-1.5">
                  <Anchor className="w-3.5 h-3.5 text-blue-600" />
                  2. 航线与港口
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      起运港口
                    </label>
                    <select
                      value={editOriginPort}
                      onChange={(e) => setEditOriginPort(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-800 focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="">-- 请选择起运港 --</option>
                      {ORIGIN_PORTS.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                      {editOriginPort && !ORIGIN_PORTS.includes(editOriginPort) && (
                        <option value={editOriginPort}>{editOriginPort} (自定义)</option>
                      )}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      清关目的港
                    </label>
                    <select
                      value={editDestinationPort}
                      onChange={(e) => setEditDestinationPort(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-800 focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="">-- 请选择清关目的港 --</option>
                      {DESTINATION_COUNTRIES.map((c) => (
                        <optgroup key={c.name} label={`${c.name} (${c.enName})`}>
                          {c.ports.map((port) => (
                            <option key={port} value={port}>
                              {port}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                      {editDestinationPort && !DESTINATION_COUNTRIES.some((c) => c.ports.includes(editDestinationPort)) && (
                        <option value={editDestinationPort}>{editDestinationPort} (自定义)</option>
                      )}
                    </select>
                  </div>
                </div>
              </div>

              {/* 3. 航运提单与船期船讯 */}
              <div className="p-3.5 bg-blue-50/40 rounded-xl border border-blue-200/80 space-y-3">
                <div className="text-xs font-bold text-blue-900 flex items-center gap-1.5 border-b border-blue-200/60 pb-1.5">
                  <Edit3 className="w-3.5 h-3.5 text-blue-600" />
                  3. 航运提单与船期船讯
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-3">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      海运提单号 (Bill of Lading / B/L No.)
                    </label>
                    <input
                      type="text"
                      placeholder="如 MCLPXMN082208, WHL01928374"
                      value={editBlNumber}
                      onChange={(e) => setEditBlNumber(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-blue-300 rounded-lg text-xs font-mono font-bold text-blue-950 focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      船公司 / 承运庄家
                    </label>
                    <input
                      type="text"
                      placeholder="如 万海航运, 中远海运"
                      value={editCarrier}
                      onChange={(e) => setEditCarrier(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-800"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      船名 / 航次
                    </label>
                    <input
                      type="text"
                      placeholder="如 WAN HAI 312 / V.S012"
                      value={editVesselVoyage}
                      onChange={(e) => setEditVesselVoyage(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      实际开船日 (ETD)
                    </label>
                    <input
                      type="date"
                      value={editSailingDate}
                      onChange={(e) => setEditSailingDate(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      预计到港日 (ETA)
                    </label>
                    <input
                      type="date"
                      value={editEta}
                      onChange={(e) => setEditEta(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      清关送达日
                    </label>
                    <input
                      type="date"
                      value={editClearanceDate}
                      onChange={(e) => setEditClearanceDate(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-800"
                    />
                  </div>
                </div>
              </div>

              {/* 4. 渠道链条与备注 */}
              <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200/80 space-y-3">
                <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5 border-b border-slate-200/60 pb-1.5">
                  <Layers className="w-3.5 h-3.5 text-indigo-600" />
                  4. 全链路渠道与备注
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-semibold text-slate-700">
                        订舱渠道
                      </label>
                      <button
                        type="button"
                        onClick={() => navigate('/v2/channels?category=FCL_BOOKING')}
                        className="text-[10px] text-blue-600 hover:underline"
                      >
                        配置 →
                      </button>
                    </div>
                    <select
                      value={editBookingChannel}
                      onChange={(e) => setEditBookingChannel(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-800 focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="">-- 请选择订舱服务商/船司 --</option>
                      {channels
                        .filter((c) => c.category === 'FCL_BOOKING')
                        .map((ch) => (
                          <option key={ch.id} value={ch.name}>
                            {ch.name} {ch.code ? `(${ch.code})` : ''} {ch.isDefault ? '⭐ [默认]' : ''}
                          </option>
                        ))}
                      {editBookingChannel && !channels.some((c) => c.name === editBookingChannel) && (
                        <option value={editBookingChannel}>
                          {editBookingChannel} (自定义/历史渠道)
                        </option>
                      )}
                    </select>
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-semibold text-slate-700">
                        国内报关渠道
                      </label>
                      <button
                        type="button"
                        onClick={() => navigate('/v2/channels?category=FCL_CUSTOMS')}
                        className="text-[10px] text-blue-600 hover:underline"
                      >
                        配置 →
                      </button>
                    </div>
                    <select
                      value={editCustomsChannel}
                      onChange={(e) => setEditCustomsChannel(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-800 focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="">-- 请选择国内报关行 --</option>
                      {channels
                        .filter((c) => c.category === 'FCL_CUSTOMS')
                        .map((ch) => (
                          <option key={ch.id} value={ch.name}>
                            {ch.name} {ch.code ? `(${ch.code})` : ''} {ch.isDefault ? '⭐ [默认]' : ''}
                          </option>
                        ))}
                      {editCustomsChannel && !channels.some((c) => c.name === editCustomsChannel) && (
                        <option value={editCustomsChannel}>
                          {editCustomsChannel} (自定义/历史渠道)
                        </option>
                      )}
                    </select>
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-semibold text-slate-700">
                        目的港清关渠道
                      </label>
                      <button
                        type="button"
                        onClick={() => navigate('/v2/channels?category=FCL_CLEARANCE')}
                        className="text-[10px] text-blue-600 hover:underline"
                      >
                        配置 →
                      </button>
                    </div>
                    <select
                      value={editClearanceChannel}
                      onChange={(e) => setEditClearanceChannel(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-800 focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="">-- 请选择目的港清关代理 --</option>
                      {channels
                        .filter((c) => c.category === 'FCL_CLEARANCE')
                        .map((ch) => (
                          <option key={ch.id} value={ch.name}>
                            {ch.name} {ch.code ? `(${ch.code})` : ''} {ch.isDefault ? '⭐ [默认]' : ''}
                          </option>
                        ))}
                      {editClearanceChannel && !channels.some((c) => c.name === editClearanceChannel) && (
                        <option value={editClearanceChannel}>
                          {editClearanceChannel} (自定义/历史渠道)
                        </option>
                      )}
                    </select>
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-semibold text-slate-700">
                        目的港拖车渠道
                      </label>
                      <button
                        type="button"
                        onClick={() => navigate('/v2/channels?category=FCL_TRUCKING')}
                        className="text-[10px] text-blue-600 hover:underline"
                      >
                        配置 →
                      </button>
                    </div>
                    <select
                      value={editTruckingChannel}
                      onChange={(e) => setEditTruckingChannel(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-800 focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="">-- 请选择港口内陆车队 --</option>
                      {channels
                        .filter((c) => c.category === 'FCL_TRUCKING')
                        .map((ch) => (
                          <option key={ch.id} value={ch.name}>
                            {ch.name} {ch.code ? `(${ch.code})` : ''} {ch.isDefault ? '⭐ [默认]' : ''}
                          </option>
                        ))}
                      {editTruckingChannel && !channels.some((c) => c.name === editTruckingChannel) && (
                        <option value={editTruckingChannel}>
                          {editTruckingChannel} (自定义/历史渠道)
                        </option>
                      )}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      拖车司机姓名
                    </label>
                    <input
                      type="text"
                      placeholder="如 Kuya Juan / 张师傅"
                      value={editDriverName}
                      onChange={(e) => setEditDriverName(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      司机联系电话
                    </label>
                    <input
                      type="text"
                      placeholder="如 0917-888-9999"
                      value={editDriverPhone}
                      onChange={(e) => setEditDriverPhone(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-mono text-slate-800"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      拖车车牌号码
                    </label>
                    <input
                      type="text"
                      placeholder="如 NBD-8821 / 闽C-89821"
                      value={editTruckPlateNo}
                      onChange={(e) => setEditTruckPlateNo(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-mono font-bold text-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      订车/提柜起运时间
                    </label>
                    <input
                      type="date"
                      value={editTruckingDate}
                      onChange={(e) => setEditTruckingDate(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      送达目的地仓库时间
                    </label>
                    <input
                      type="date"
                      value={editDestArrivedDate}
                      onChange={(e) => setEditDestArrivedDate(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-800"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      备注说明
                    </label>
                    <input
                      type="text"
                      placeholder="如 特殊柜位、查验记录、堆存期提醒等..."
                      value={editNote}
                      onChange={(e) => setEditNote(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-800"
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-slate-100 sticky bottom-0 bg-white z-10">
              <button
                type="button"
                onClick={() => handleDeleteContainer(editingContainer)}
                className="px-3 py-2 text-red-600 hover:text-red-700 hover:bg-red-50 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                删除此货柜
              </button>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setEditingContainer(null)}
                  className="px-4 py-2 text-slate-600 text-xs font-semibold hover:text-slate-800"
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="px-6 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-xs font-bold shadow-md transition-all"
                >
                  保存货柜修改
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
