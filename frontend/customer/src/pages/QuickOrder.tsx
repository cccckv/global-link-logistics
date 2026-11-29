import { getApiErrorField } from '../lib/api-error';
import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Download, Loader2 } from 'lucide-react';
import { quickOrderApi, contactApi, userApi, uploadApi, type QuickOrderType, type CreateQuickOrderInput, type ContactAddress } from '../lib/api';

const DESTINATION_PORTS: Record<string, string[]> = {
  vietnam: ['胡志明港', '海防港', '岘港港', '归仁港', '头顿港'],
  thailand: ['林查班港', '曼谷港', '兰差邦港', '宋卡港'],
  malaysia: ['巴生港', '槟城港', '柔佛港', '关丹港', '山打根港'],
  singapore: ['新加坡港'],
  indonesia: ['丹戎不碌港', '泗水港', '棉兰港', '马辰港', '望加锡港', '巨港港'],
  philippines: ['马尼拉南港', '马尼拉北港', '宿务港', '达沃港', '苏比克湾港', '伊洛伊洛港'],
  myanmar: ['仰光港', '土瓦港', '皎漂港'],
  cambodia: ['西哈努克港', '金边港'],
  laos: ['万象内陆港', '沙湾拿吉港'],
  brunei: ['摩拉港', '斯里巴加湾港'],
};

interface User {
  id: string;
  name: string;
  phone: string;
  userRole: string;
}

type ShipmentType = 'SEA_LCL' | 'AIR' | 'LAND' | 'BATCH' | 'SEA_FCL' | 'PARCEL';

interface PackageItem {
  id: number;
  trackingNumber: string;
  productName: string;
  quantity: string;
  length: string;
  width: string;
  height: string;
  weight: string;
  cnyUnitPrice: string;
  phpUnitPrice: string;
  channelUnitPricePhp: string;
  channelUnitPriceCny: string;
  receivableCurrency: 'CNY' | 'PHP';
  payableCurrency: 'CNY' | 'PHP';
}

interface ContainerItem {
  id: number;
  containerType: string;
  quantity: string;
  weight: string;
  products: string;
  productName: string;
  cnyUnitPrice: string;
  phpUnitPrice: string;
  channelUnitPricePhp: string;
  channelUnitPriceCny: string;
  receivableCurrency: 'CNY' | 'PHP';
  payableCurrency: 'CNY' | 'PHP';
}

interface FormData {
  warehouse: string;
  destination: string;
  note: string;
  userMark: string;
  userMarkId: string;
  mark: string;
  voyageNumber: string;
  airWaybillNumber: string;
  recipientContact: string;
  recipientName: string;
  recipientCompany: string;
  recipientPhone: string;
  recipientRegion: string;
  recipientAddress: string;
  recipientReceivedAt: string;
  receiptFiles: { file?: File; previewUrl: string; fileName: string; url: string }[];
  carPickupReceivable: string;
  carPickupActual: string;
  overseasContact: string;
  overseasName: string;
  overseasCompany: string;
  overseasPhone: string;
  overseasRegion: string;
  overseasAddress: string;
  overseasReceivedAt: string;
  overseasReceiptFiles: { file?: File; previewUrl: string; fileName: string; url: string }[];
  packages: PackageItem[];
  originPort: string;
  destinationPort: string;
  billOfLading: string;
  containerNumber: string;
  bookingChannel: string;
  customsDeclarationChannel: string;
  customsClearanceChannel: string;
  loadingDate: string;
  eta: string;
  portGateFee: string;
  truckingFee: string;
  customsCertFee: string;
  bookingFee: string;
  thcOverstayFee: string;
  totalShippingDays: string;
  containers: ContainerItem[];
}

const SHIPMENT_TABS = [
  { key: 'SEA_LCL', label: '海运拼柜', type: 'standard' },
  { key: 'AIR', label: '空运快递', type: 'standard' },
  { key: 'BATCH', label: '批量导入拼柜', type: 'batch' },
  { key: 'SEA_FCL', label: '海运整柜', type: 'fcl' },
] as const;

const initialFormData: FormData = {
  warehouse: '',
  destination: '',
  note: '',
  userMark: '',
  userMarkId: '',
  mark: '',
  voyageNumber: '',
  airWaybillNumber: '',
  recipientContact: '',
  recipientName: '',
  recipientCompany: '',
  recipientPhone: '',
  recipientRegion: '',
  recipientAddress: '',
  recipientReceivedAt: '',
  receiptFiles: [],
  carPickupReceivable: '',
  carPickupActual: '',
  overseasContact: '',
  overseasName: '',
  overseasCompany: '',
  overseasPhone: '',
  overseasRegion: '',
  overseasAddress: '',
  overseasReceivedAt: '',
  overseasReceiptFiles: [],
  packages: [
    {
      id: 1,
      trackingNumber: '',
      productName: '',
      quantity: '1',
      length: '',
      width: '',
      height: '',
      weight: '',
      cnyUnitPrice: '',
      phpUnitPrice: '',
      channelUnitPricePhp: '',
      channelUnitPriceCny: '',
      receivableCurrency: 'CNY' as const,
      payableCurrency: 'CNY' as const,
    },
  ],
  originPort: '',
  destinationPort: '',
  billOfLading: '',
  containerNumber: '',
  bookingChannel: '',
  customsDeclarationChannel: '',
  customsClearanceChannel: '',
  loadingDate: '',
  eta: '',
  portGateFee: '',
  truckingFee: '',
  customsCertFee: '',
  bookingFee: '',
  thcOverstayFee: '',
  totalShippingDays: '',
  containers: [
    {
      id: 1,
      containerType: '20GP',
      quantity: '0',
      weight: '0',
      products: '',
      productName: '',
      cnyUnitPrice: '',
      phpUnitPrice: '',
      channelUnitPricePhp: '',
      channelUnitPriceCny: '',
      receivableCurrency: 'CNY' as const,
      payableCurrency: 'CNY' as const,
    },
  ],
};

export default function QuickOrder() {
  const [activeTab, setActiveTab] = useState<ShipmentType>('SEA_LCL');
  const [formDataMap, setFormDataMap] = useState<Record<ShipmentType, FormData>>({
    SEA_LCL: JSON.parse(JSON.stringify(initialFormData)),
    AIR: JSON.parse(JSON.stringify(initialFormData)),
    LAND: JSON.parse(JSON.stringify(initialFormData)),
    BATCH: JSON.parse(JSON.stringify(initialFormData)),
    SEA_FCL: JSON.parse(JSON.stringify(initialFormData)),
    PARCEL: JSON.parse(JSON.stringify(initialFormData)),
  });

  const [recipientAddresses, setRecipientAddresses] = useState<ContactAddress[]>([]);
  const [overseasAddresses, setOverseasAddresses] = useState<ContactAddress[]>([]);
  const [isLoadingAddresses, setIsLoadingAddresses] = useState(false);
  const [regularUsers, setRegularUsers] = useState<User[]>([]);
  const [isLoadingUsers, setIsLoadingUsers] = useState(false);

  useEffect(() => {
    loadAddresses();
    loadRegularUsers();
  }, []);

  const loadAddresses = async () => {
    setIsLoadingAddresses(true);
    try {
      const [recipientRes, overseasRes] = await Promise.all([
        contactApi.getRecipientAddresses(),
        contactApi.getOverseasAddresses(),
      ]);
      setRecipientAddresses(recipientRes.data.data);
      setOverseasAddresses(overseasRes.data.data);
    } catch (error) {
      console.error('加载地址失败:', error);
    } finally {
      setIsLoadingAddresses(false);
    }
  };

  const loadRegularUsers = async () => {
    setIsLoadingUsers(true);
    try {
      const response = await userApi.list({ limit: 1000 });
      const users = response.data.data.filter((user: User) => user.userRole === 'USER');
      setRegularUsers(users);
    } catch (error) {
      console.error('加载用户列表失败:', error);
    } finally {
      setIsLoadingUsers(false);
    }
  };

  const handleRecipientAddressSelect = (addressId: string) => {
    const selected = recipientAddresses.find(a => a.id === addressId);
    if (selected) {
      updateFormData('recipientContact', addressId);
      updateFormData('recipientName', selected.name);
      updateFormData('recipientCompany', selected.company || '');
      updateFormData('recipientPhone', selected.phone);
      updateFormData('recipientRegion', selected.region || '');
      updateFormData('recipientAddress', selected.address);
    }
  };

  const handleOverseasAddressSelect = (addressId: string) => {
    const selected = overseasAddresses.find(a => a.id === addressId);
    if (selected) {
      updateFormData('overseasContact', addressId);
      updateFormData('overseasName', selected.name);
      updateFormData('overseasCompany', selected.company || '');
      updateFormData('overseasPhone', selected.phone);
      updateFormData('overseasRegion', selected.region || '');
      updateFormData('overseasAddress', selected.address);
    }
  };

  const handleUserMarkSelect = async (userId: string) => {
    if (!userId) {
      updateFormData('userMark', '');
      updateFormData('userMarkId', '');
      return;
    }
    const user = regularUsers.find(u => u.id === userId);
    if (user) {
      updateFormData('userMark', user.name);
      updateFormData('userMarkId', userId);
    }
    try {
      const res = await contactApi.getOverseasAddressesByUserId(userId);
      const addrs = res.data.data;
      if (addrs.length === 0) {
        toast.info('该用户暂无海外收件地址');
        updateFormData('overseasContact', '');
        updateFormData('overseasName', '');
        updateFormData('overseasCompany', '');
        updateFormData('overseasPhone', '');
        updateFormData('overseasRegion', '');
        updateFormData('overseasAddress', '');
      } else {
        const defaultAddr = addrs.find(a => a.isDefault) || addrs[0];
        updateFormData('overseasContact', defaultAddr.id);
        updateFormData('overseasName', defaultAddr.name);
        updateFormData('overseasCompany', defaultAddr.company || '');
        updateFormData('overseasPhone', defaultAddr.phone);
        updateFormData('overseasRegion', defaultAddr.region || '');
        updateFormData('overseasAddress', defaultAddr.address);
        setOverseasAddresses(addrs);
      }
    } catch {
      toast.error('获取海外收件地址失败');
    }
  };

  const currentData = formDataMap[activeTab];

  const updateFormData = <K extends keyof FormData>(field: K, value: FormData[K]) => {
    setFormDataMap(prev => ({
      ...prev,
      [activeTab]: {
        ...prev[activeTab],
        [field]: value,
      },
    }));
  };

  const addPackage = () => {
    const newId = Math.max(...currentData.packages.map(p => p.id), 0) + 1;
    updateFormData('packages', [...currentData.packages, {
      id: newId,
      trackingNumber: '',
      productName: '',
      quantity: '1',
      length: '',
      width: '',
      height: '',
      weight: '',
      cnyUnitPrice: '',
      phpUnitPrice: '',
      channelUnitPricePhp: '',
      channelUnitPriceCny: '',
      receivableCurrency: 'CNY' as const,
      payableCurrency: 'CNY' as const,
    }]);
  };

  const removePackage = (id: number) => {
    if (currentData.packages.length > 1) {
      updateFormData('packages', currentData.packages.filter(p => p.id !== id));
    }
  };

  const updatePackage = (id: number, field: keyof PackageItem, value: string) => {
    const updatedPackages = currentData.packages.map(p =>
      p.id === id ? { ...p, [field]: value } : p
    );
    updateFormData('packages', updatedPackages);
  };

  const updatePackageFields = (id: number, fields: Partial<PackageItem>) => {
    const updatedPackages = currentData.packages.map(p =>
      p.id === id ? { ...p, ...fields } : p
    );
    updateFormData('packages', updatedPackages);
  };

  const addContainer = () => {
    const newId = Math.max(...currentData.containers.map(c => c.id), 0) + 1;
    updateFormData('containers', [...currentData.containers, {
      id: newId,
      containerType: '20GP',
      quantity: '0',
      weight: '0',
      products: '',
      productName: '',
      cnyUnitPrice: '',
      phpUnitPrice: '',
      channelUnitPricePhp: '',
      channelUnitPriceCny: '',
      receivableCurrency: 'CNY' as const,
      payableCurrency: 'CNY' as const,
    }]);
  };

  const removeContainer = (id: number) => {
    if (currentData.containers.length > 1) {
      updateFormData('containers', currentData.containers.filter(c => c.id !== id));
    }
  };

  const updateContainer = <K extends keyof ContainerItem>(id: number, field: K, value: ContainerItem[K]) => {
    const updatedContainers = currentData.containers.map(c =>
      c.id === id ? { ...c, [field]: value } : c
    );
    updateFormData('containers', updatedContainers);
  };

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const navigate = useNavigate();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    
    if (currentTabType === 'batch') {
      if (!currentData.warehouse) {
        toast.error('请选择渠道');
        return;
      }
      if (!currentData.destination) {
        toast.error('请选择目的地');
        return;
      }
      toast.info('批量导入功能待实现');
      return;
    }

    if (!currentData.destination) {
      toast.error('请选择目的地');
      return;
    }

    if (currentTabType === 'fcl') {
      if (!currentData.warehouse) {
        toast.error('请选择起运点');
        return;
      }
      if (!currentData.destination) {
        toast.error('请选择目的地');
        return;
      }
      
      const hasEmptyContainer = currentData.containers.some(c => 
        !c.quantity || !c.weight || !c.productName
      );
      if (hasEmptyContainer) {
        toast.error('请填写所有集装箱的件数、重量、产品名称');
        return;
      }

      const missingReceivablePrice = currentData.containers.some(c =>
        !c.cnyUnitPrice && !c.phpUnitPrice
      );
      if (missingReceivablePrice) {
        toast.error('请填写所有集装箱的应收总价');
        return;
      }

      const missingPayablePrice = currentData.containers.some(c =>
        !c.channelUnitPricePhp && !c.channelUnitPriceCny
      );
      if (missingPayablePrice) {
        toast.error('请填写所有集装箱的应付总价');
        return;
      }
      
      
      const invalidQuantity = currentData.containers.some(c => 
        parseInt(c.quantity) <= 0
      );
      if (invalidQuantity) {
        toast.error('集装箱件数必须大于0');
        return;
      }
      
      const invalidWeight = currentData.containers.some(c => 
        parseFloat(c.weight) <= 0
      );
      if (invalidWeight) {
        toast.error('集装箱重量必须大于0');
        return;
      }
    }

    if (currentTabType === 'standard' && !currentData.warehouse) {
      toast.error('请选择渠道');
      return;
    }

    if (currentTabType === 'standard') {
      const filledPackages = currentData.packages.filter(p => p.productName || p.weight);

      const missingProductName = filledPackages.some(p => !p.productName);
      if (missingProductName) {
        toast.error('请填写每条申报信息的品名');
        return;
      }

      const missingReceivable = filledPackages.some(p => !p.cnyUnitPrice && !p.phpUnitPrice);
      if (missingReceivable) {
        toast.error('请填写每条申报信息的应收单价');
        return;
      }

      const missingPayable = filledPackages.some(p => !p.channelUnitPriceCny && !p.channelUnitPricePhp);
      if (missingPayable) {
        toast.error('请填写每条申报信息的应付单价');
        return;
      }
    }

    setIsSubmitting(true);

    try {
      let receipts: { receiptUrl: string; receiptFileName: string }[] = [];

      if (currentData.receiptFiles.length > 0) {
        const pendingUploads = currentData.receiptFiles.filter(r => r.file);
        const alreadyUploaded = currentData.receiptFiles.filter(r => !r.file);

        if (pendingUploads.length > 0) {
          toast.loading('上传收件凭证...', { id: 'upload-receipt' });
          const uploadResults = await Promise.all(
            pendingUploads.map(r => uploadApi.uploadReceipt(r.file!))
          );
          toast.dismiss('upload-receipt');
          receipts = [
            ...alreadyUploaded.map(r => ({ receiptUrl: r.url, receiptFileName: r.fileName })),
            ...uploadResults.map(res => ({ receiptUrl: res.data.fileUrl, receiptFileName: res.data.fileName })),
          ];
        } else {
          receipts = alreadyUploaded.map(r => ({ receiptUrl: r.url, receiptFileName: r.fileName }));
        }
      }

      let overseasReceipts: { receiptUrl: string; receiptFileName: string }[] = [];

      if (currentData.overseasReceiptFiles.length > 0) {
        const pendingUploads = currentData.overseasReceiptFiles.filter(r => r.file);
        const alreadyUploaded = currentData.overseasReceiptFiles.filter(r => !r.file);

        if (pendingUploads.length > 0) {
          toast.loading('上传海外收件凭证...', { id: 'upload-overseas-receipt' });
          const uploadResults = await Promise.all(
            pendingUploads.map(r => uploadApi.uploadReceipt(r.file!))
          );
          toast.dismiss('upload-overseas-receipt');
          overseasReceipts = [
            ...alreadyUploaded.map(r => ({ receiptUrl: r.url, receiptFileName: r.fileName })),
            ...uploadResults.map(res => ({ receiptUrl: res.data.fileUrl, receiptFileName: res.data.fileName })),
          ];
        } else {
          overseasReceipts = alreadyUploaded.map(r => ({ receiptUrl: r.url, receiptFileName: r.fileName }));
        }
      }

      const orderData: CreateQuickOrderInput = {
        orderType: activeTab as QuickOrderType,
        destination: currentData.destination,
        note: currentData.note || undefined,
        userMark: currentData.userMark || undefined,
        markUserId: currentData.userMarkId || undefined,
        receivedAt: currentData.recipientReceivedAt || undefined,
        overseasReceivedAt: currentData.overseasReceivedAt || undefined,
        receipts: receipts.length > 0 ? receipts : undefined,
        overseasReceipts: overseasReceipts.length > 0 ? overseasReceipts : undefined,
        mark: currentData.mark || undefined,
        voyageNumber: activeTab !== 'AIR' ? (currentData.voyageNumber || undefined) : undefined,
        airWaybillNumber: activeTab === 'AIR' ? (currentData.airWaybillNumber || undefined) : undefined,
        carPickupReceivable: currentData.carPickupReceivable ? parseFloat(currentData.carPickupReceivable) : undefined,
        carPickupActual: currentData.carPickupActual ? parseFloat(currentData.carPickupActual) : undefined,
        recipientAddress: {
          name: currentData.recipientName || '-',
          company: currentData.recipientCompany || undefined,
          phone: currentData.recipientPhone || '-',
          region: currentData.recipientRegion || undefined,
          address: currentData.recipientAddress || '-',
        },
      };

      if (currentData.overseasName && currentData.overseasPhone && currentData.overseasAddress) {
        orderData.overseasAddress = {
          name: currentData.overseasName,
          company: currentData.overseasCompany || undefined,
          phone: currentData.overseasPhone,
          region: currentData.overseasRegion || undefined,
          address: currentData.overseasAddress,
        };
      }

      if (currentTabType === 'fcl') {
        orderData.warehouse = currentData.warehouse || undefined;
        orderData.destinationPort = currentData.destinationPort || undefined;
        orderData.billOfLading = currentData.billOfLading || undefined;
        orderData.containerNumber = currentData.containerNumber || undefined;
        orderData.bookingChannel = currentData.bookingChannel || undefined;
        orderData.customsDeclarationChannel = currentData.customsDeclarationChannel || undefined;
        orderData.customsClearanceChannel = currentData.customsClearanceChannel || undefined;
        orderData.loadingDate = currentData.loadingDate || undefined;
        orderData.eta = currentData.eta || undefined;
        orderData.portGateFee = currentData.portGateFee ? parseFloat(currentData.portGateFee) : undefined;
        orderData.truckingFee = currentData.truckingFee ? parseFloat(currentData.truckingFee) : undefined;
        orderData.customsCertFee = currentData.customsCertFee ? parseFloat(currentData.customsCertFee) : undefined;
        orderData.bookingFee = currentData.bookingFee ? parseFloat(currentData.bookingFee) : undefined;
        orderData.thcOverstayFee = currentData.thcOverstayFee ? parseFloat(currentData.thcOverstayFee) : undefined;
        orderData.totalShippingDays = currentData.totalShippingDays ? parseInt(currentData.totalShippingDays) : undefined;
        orderData.containers = currentData.containers.map(c => ({
          containerType: c.containerType,
          quantity: parseInt(c.quantity) || 0,
          weight: c.weight ? parseFloat(c.weight) : undefined,
          productsJson: c.products || undefined,
        }));
        // 海运整柜：每个集装箱对应一条申报信息
        orderData.declarations = currentData.containers.map(c => ({
          productName: c.productName,
          weight: c.weight ? parseFloat(c.weight) : 0,
          cnyUnitPrice: c.cnyUnitPrice ? parseFloat(c.cnyUnitPrice) : undefined,
          phpUnitPrice: c.phpUnitPrice ? parseFloat(c.phpUnitPrice) : undefined,
          channelUnitPricePhp: c.channelUnitPricePhp ? parseFloat(c.channelUnitPricePhp) : undefined,
          channelUnitPriceCny: c.channelUnitPriceCny ? parseFloat(c.channelUnitPriceCny) : undefined,
        }));
      } else if (currentTabType === 'standard') {
        orderData.warehouse = currentData.warehouse;
        if (activeTab !== 'AIR') orderData.destinationPort = currentData.destinationPort || undefined;
        orderData.declarations = currentData.packages.map(p => ({
          trackingNumber: p.trackingNumber || undefined,
          productName: p.productName,
          quantity: parseInt(p.quantity) || 1,
          length: p.length ? parseFloat(p.length) : undefined,
          width: p.width ? parseFloat(p.width) : undefined,
          height: p.height ? parseFloat(p.height) : undefined,
          weight: parseFloat(p.weight),
          cnyUnitPrice: p.cnyUnitPrice ? parseFloat(p.cnyUnitPrice) : undefined,
          phpUnitPrice: p.phpUnitPrice ? parseFloat(p.phpUnitPrice) : undefined,
          channelUnitPricePhp: p.channelUnitPricePhp ? parseFloat(p.channelUnitPricePhp) : undefined,
          channelUnitPriceCny: p.channelUnitPriceCny ? parseFloat(p.channelUnitPriceCny) : undefined,
        })).filter(d => d.productName);
      }

      const response = await quickOrderApi.create(orderData);
      
      currentData.receiptFiles.forEach(r => {
        if (r.file && r.previewUrl) URL.revokeObjectURL(r.previewUrl);
      });

      toast.success(`订单创建成功！订单号: ${response.data.orderNumber}`);
      
      await loadAddresses();
      
      setFormDataMap(prev => ({
        ...prev,
        [activeTab]: JSON.parse(JSON.stringify(initialFormData)),
      }));
      
      navigate(`/order/detail/${response.data.orderId}`);
    } catch (error) {
      console.error('创建订单失败:', error);
      const errorMessage = getApiErrorField(error, 'message') || getApiErrorField(error, 'error') || '创建订单失败，请重试';
      setSubmitError(errorMessage);
      toast.error(`创建订单失败: ${errorMessage}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleReset = () => {
    setFormDataMap(prev => ({
      ...prev,
      [activeTab]: JSON.parse(JSON.stringify(initialFormData)),
    }));
  };

  const handleResetRecipientInfo = () => {
    updateFormData('recipientContact', '');
    updateFormData('recipientName', '');
    updateFormData('recipientCompany', '');
    updateFormData('recipientPhone', '');
    updateFormData('recipientRegion', '');
    updateFormData('recipientAddress', '');
  };

  const handleResetOverseasInfo = () => {
    updateFormData('overseasContact', '');
    updateFormData('overseasName', '');
    updateFormData('overseasCompany', '');
    updateFormData('overseasPhone', '');
    updateFormData('overseasRegion', '');
    updateFormData('overseasAddress', '');
  };

  const handleTabChange = (tab: ShipmentType) => {
    setActiveTab(tab);
    if (tab === 'AIR') updateFormData('destinationPort', '');
  };

  const currentTabType = SHIPMENT_TABS.find(t => t.key === activeTab)?.type || 'standard';

  return (
    <div className="min-h-screen bg-gray-50">
      <div className="max-w-[1600px] mx-auto p-8">
        <div className="bg-white rounded-lg shadow-sm">
          <div className="px-8 py-6 border-b">
            <h1 className="text-2xl font-semibold text-gray-900">立即下单</h1>
          </div>

          <form onSubmit={handleSubmit}>
            <div className="px-8 py-6 border-b bg-gray-50">
              <div className="text-sm font-medium text-gray-700 mb-4">订单类型</div>
              <div className="flex gap-3 flex-wrap">
                {SHIPMENT_TABS.map(tab => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => handleTabChange(tab.key as ShipmentType)}
                    className={`px-6 py-2.5 text-sm font-medium rounded-lg transition-all ${
                      activeTab === tab.key
                        ? 'bg-blue-500 text-white shadow-md'
                        : 'bg-white text-gray-700 border border-gray-300 hover:bg-gray-50 hover:border-gray-400'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

             {currentTabType === 'fcl' ? (
               <div className="px-8 py-8">
                 <h2 className="text-lg font-medium text-gray-900 mb-6">添加运输信息</h2>
                 
                 <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 mb-8">
                   <div className="space-y-2">
                     <label className="block text-sm font-medium text-gray-700">
                       <span className="text-red-500">*</span>起运点
                     </label>
                     <select
                       value={currentData.warehouse}
                       onChange={(e) => updateFormData('warehouse', e.target.value)}
                       className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                     >
                       <option value="">请选择起运点</option>
                       <option value="青岛">青岛</option>
                       <option value="天津">天津</option>
                       <option value="上海">上海</option>
                       <option value="宁波">宁波</option>
                       <option value="厦门">厦门</option>
                       <option value="广州">广州</option>
                     </select>
                   </div>

                   <div className="space-y-2">
                     <label className="block text-sm font-medium text-gray-700">
                       <span className="text-red-500">*</span>目的地
                     </label>
                     <select
                       value={currentData.destination}
                       onChange={(e) => { updateFormData('destination', e.target.value); updateFormData('destinationPort', ''); }}
                       className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                     >
                       <option value="">请选择目的地</option>
                       <option value="vietnam">越南</option>
                       <option value="thailand">泰国</option>
                       <option value="malaysia">马来西亚</option>
                       <option value="singapore">新加坡</option>
                       <option value="indonesia">印度尼西亚</option>
                       <option value="philippines">菲律宾</option>
                       <option value="myanmar">缅甸</option>
                       <option value="cambodia">柬埔寨</option>
                       <option value="laos">老挝</option>
                       <option value="brunei">文莱</option>
                     </select>
                   </div>

                   {currentData.destination && (
                   <div className="space-y-2">
                     <label className="block text-sm font-medium text-gray-700">目的地港口</label>
                     <select
                       value={currentData.destinationPort}
                       onChange={(e) => updateFormData('destinationPort', e.target.value)}
                       className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                     >
                       <option value="">请选择目的地港口</option>
                       {(DESTINATION_PORTS[currentData.destination] || []).map(port => (
                         <option key={port} value={port}>{port}</option>
                       ))}
                     </select>
                   </div>
                   )}

                   <div className="space-y-2">
                     <label className="block text-sm font-medium text-gray-700">航运航次</label>
                     <input
                       type="text"
                       placeholder="请输入航运航次"
                       value={currentData.voyageNumber}
                       onChange={(e) => updateFormData('voyageNumber', e.target.value)}
                       className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                     />
                   </div>

                   <div className="space-y-2">
                     <label className="block text-sm font-medium text-gray-700">提单号</label>
                     <input
                       type="text"
                       placeholder="请输入提单号"
                       value={currentData.billOfLading}
                       onChange={(e) => updateFormData('billOfLading', e.target.value)}
                       className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                     />
                   </div>

                    <div className="space-y-2">
                      <label className="block text-sm font-medium text-gray-700">柜号</label>
                      <input
                        type="text"
                        placeholder="请输入柜号"
                        value={currentData.containerNumber}
                        onChange={(e) => updateFormData('containerNumber', e.target.value)}
                        className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                      />
                    </div>

                    <div className="space-y-2">
                      <label className="block text-sm font-medium text-gray-700">订舱渠道</label>
                      <input
                        type="text"
                        placeholder="请输入订舱渠道"
                        value={currentData.bookingChannel}
                        onChange={(e) => updateFormData('bookingChannel', e.target.value)}
                        className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                      />
                    </div>

                    <div className="space-y-2">
                      <label className="block text-sm font-medium text-gray-700">报关渠道</label>
                      <input
                        type="text"
                        placeholder="请输入报关渠道"
                        value={currentData.customsDeclarationChannel}
                        onChange={(e) => updateFormData('customsDeclarationChannel', e.target.value)}
                        className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                      />
                    </div>

                    <div className="space-y-2">
                      <label className="block text-sm font-medium text-gray-700">清关渠道</label>
                      <input
                        type="text"
                        placeholder="请输入清关渠道"
                        value={currentData.customsClearanceChannel}
                        onChange={(e) => updateFormData('customsClearanceChannel', e.target.value)}
                        className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                      />
                    </div>

                    <div className="space-y-2">
                      <label className="block text-sm font-medium text-gray-700">装柜时间</label>
                     <input
                       type="date"
                       value={currentData.loadingDate}
                       onChange={(e) => updateFormData('loadingDate', e.target.value)}
                       onClick={(e) => { const el = e.currentTarget; if ('showPicker' in el) (el as HTMLInputElement).showPicker(); }}
                       className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent cursor-pointer"
                     />
                   </div>

                    <div className="space-y-2">
                      <label className="block text-sm font-medium text-gray-700">预计到港时间</label>
                      <input
                        type="date"
                        value={currentData.eta}
                        onChange={(e) => updateFormData('eta', e.target.value)}
                        onClick={(e) => { const el = e.currentTarget; if ('showPicker' in el) (el as HTMLInputElement).showPicker(); }}
                        className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent cursor-pointer"
                      />
                    </div>

                    <div className="space-y-2">
                      <label className="block text-sm font-medium text-gray-700">总计航运时间 (天)</label>
                      <input
                        type="number"
                        placeholder="请输入航运天数"
                        value={currentData.totalShippingDays}
                        onChange={(e) => updateFormData('totalShippingDays', e.target.value)}
                        min="0"
                        step="1"
                        className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                      />
                    </div>

                    <div className="space-y-2">
                      <label className="block text-sm font-medium text-gray-700">备注</label>
                     <input
                       type="text"
                       placeholder="请输入订单备注"
                       value={currentData.note}
                       onChange={(e) => updateFormData('note', e.target.value)}
                       className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                     />
                   </div>

                   <div className="space-y-2">
                     <label className="block text-sm font-medium text-gray-700">用户唛头</label>
                     <select
                       value={currentData.userMarkId}
                       onChange={(e) => handleUserMarkSelect(e.target.value)}
                       disabled={isLoadingUsers}
                       className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent disabled:bg-gray-100 disabled:cursor-not-allowed"
                     >
                       <option value="">请选择用户唛头</option>
                       {regularUsers.map((user) => (
                         <option key={user.id} value={user.id}>
                           {user.name} ({user.phone})
                         </option>
                       ))}
                     </select>
                   </div>
                 </div>

                <div className="border-b pb-8 mb-8">
                  <div className="mb-6">
                    <h2 className="text-lg font-medium text-gray-900">填写收货信息</h2>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
                    <div className="space-y-2 md:col-span-2">
                      <label className="block text-sm font-medium text-gray-700">收件凭证</label>
                      <div className="space-y-2">
                        {currentData.receiptFiles.length > 0 && (
                          <div className="space-y-2">
                            {currentData.receiptFiles.map((receipt, idx) => (
                              <div key={idx} className="flex items-center gap-3 p-3 border border-gray-300 rounded-lg bg-gray-50">
                                <img
                                  src={receipt.previewUrl || receipt.url}
                                  alt="收件凭证"
                                  className="w-16 h-16 object-cover rounded flex-shrink-0"
                                />
                                <div className="flex-1 min-w-0">
                                  <p className="text-sm text-gray-700 truncate">{receipt.fileName}</p>
                                  <p className="text-xs text-gray-500 mt-1">{receipt.file ? '待上传' : '已上传'}</p>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (receipt.file && receipt.previewUrl) URL.revokeObjectURL(receipt.previewUrl);
                                    updateFormData('receiptFiles', currentData.receiptFiles.filter((_, i) => i !== idx));
                                  }}
                                  className="px-3 py-1.5 text-sm text-red-600 hover:bg-red-50 rounded transition-colors flex-shrink-0"
                                >
                                  删除
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                        <label className="flex flex-col items-center justify-center w-full h-32 border-2 border-gray-300 border-dashed rounded-lg cursor-pointer hover:bg-gray-50 transition-colors">
                          <div className="flex flex-col items-center justify-center pt-5 pb-6">
                            <svg className="w-8 h-8 mb-3 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
                            </svg>
                            <p className="mb-2 text-sm text-gray-500">
                              <span className="font-semibold">点击上传</span> 或拖拽图片到此处（可多选）
                            </p>
                            <p className="text-xs text-gray-500">支持 JPG、PNG、GIF、WEBP，每张最大10MB</p>
                          </div>
                          <input
                            type="file"
                            className="hidden"
                            accept="image/jpeg,image/png,image/gif,image/webp"
                            multiple
                            onChange={async (e) => {
                              const files = Array.from(e.target.files || []);
                              if (files.length === 0) return;
                              const allowedTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
                              const newItems: { file: File; previewUrl: string; fileName: string; url: string }[] = [];
                              for (const file of files) {
                                if (file.size > 10 * 1024 * 1024) { toast.error(`${file.name} 超过10MB，已跳过`); continue; }
                                if (!allowedTypes.includes(file.type)) { toast.error(`${file.name} 格式不支持，已跳过`); continue; }
                                try {
                                  const previewUrl = URL.createObjectURL(file);
                                  newItems.push({ file, previewUrl, fileName: file.name, url: previewUrl });
                                } catch { toast.error(`读取 ${file.name} 失败`); }
                              }
                              if (newItems.length > 0) {
                                updateFormData('receiptFiles', [...currentData.receiptFiles, ...newItems]);
                              }
                              e.target.value = '';
                            }}
                          />
                        </label>
                      </div>
                    </div>
                  </div>
                </div>

                 <div className="border-b pb-8 mb-8">
                   <div className="flex items-center justify-between mb-6">
                     <h2 className="text-lg font-medium text-gray-900">填写海外收件人信息</h2>
                     <button
                       type="button"
                       onClick={handleResetOverseasInfo}
                       className="px-4 py-2 text-sm border border-gray-300 rounded-lg hover:bg-gray-50 font-medium"
                     >
                       重置海外收件信息
                     </button>
                   </div>

                   <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
                     <div className="space-y-2">
                       <label className="block text-sm font-medium text-gray-700">海外收件人管理</label>
                       <select
                         value={currentData.overseasContact}
                         onChange={(e) => handleOverseasAddressSelect(e.target.value)}
                         className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                         disabled={isLoadingAddresses}
                       >
                         <option value="">请选择海外收件人</option>
                         {overseasAddresses.map(addr => (
                           <option key={addr.id} value={addr.id}>
                             {addr.name} - {addr.phone}
                           </option>
                         ))}
                       </select>
                     </div>

                     <div className="space-y-2">
                       <label className="block text-sm font-medium text-gray-700">海外收件人</label>
                       <input
                         type="text"
                         placeholder="请输入海外收件人"
                         value={currentData.overseasName}
                         onChange={(e) => updateFormData('overseasName', e.target.value)}
                         className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                       />
                     </div>

                     <div className="space-y-2">
                       <label className="block text-sm font-medium text-gray-700">公司</label>
                       <input
                         type="text"
                         placeholder="请输入公司名称"
                        value={currentData.overseasCompany}
                        onChange={(e) => updateFormData('overseasCompany', e.target.value)}
                        className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                      />
                    </div>

                    <div className="space-y-2">
                      <label className="block text-sm font-medium text-gray-700">手机号码</label>
                      <input
                        type="text"
                        placeholder="请输入手机号码"
                        value={currentData.overseasPhone}
                        onChange={(e) => updateFormData('overseasPhone', e.target.value)}
                        className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                      />
                    </div>

                    <div className="space-y-2">
                      <label className="block text-sm font-medium text-gray-700">所在地区</label>
                      <select
                        value={currentData.overseasRegion}
                        onChange={(e) => updateFormData('overseasRegion', e.target.value)}
                        className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                      >
                        <option value="">请选择国家/地区</option>
                        <option value="philippines">菲律宾</option>
                        <option value="malaysia">马来西亚</option>
                        <option value="singapore">新加坡</option>
                        <option value="vietnam">越南</option>
                        <option value="thailand">泰国</option>
                        <option value="indonesia">印度尼西亚</option>
                        <option value="usa">美国</option>
                        <option value="canada">加拿大</option>
                        <option value="australia">澳大利亚</option>
                        <option value="uk">英国</option>
                        <option value="germany">德国</option>
                        <option value="france">法国</option>
                        <option value="japan">日本</option>
                        <option value="korea">韩国</option>
                        <option value="hongkong">香港</option>
                        <option value="taiwan">台湾</option>
                      </select>
                    </div>

                    <div className="space-y-2 md:col-span-2">
                      <label className="block text-sm font-medium text-gray-700">详细地址</label>
                      <input
                        type="text"
                        placeholder="请输入详细地址"
                        value={currentData.overseasAddress}
                        onChange={(e) => updateFormData('overseasAddress', e.target.value)}
                        className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                      />
                    </div>

                    <div className="space-y-2">
                      <label className="block text-sm font-medium text-gray-700">海外签收时间</label>
                      <input
                        type="date"
                        value={currentData.overseasReceivedAt}
                        onChange={(e) => updateFormData('overseasReceivedAt', e.target.value)}
                        onClick={(e) => { const el = e.currentTarget; if ('showPicker' in el) (el as HTMLInputElement).showPicker(); }}
                        className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent cursor-pointer"
                      />
                    </div>

                    <div className="space-y-2 md:col-span-2">
                      <label className="block text-sm font-medium text-gray-700">海外收件凭证</label>
                      <div className="space-y-2">
                        {currentData.overseasReceiptFiles.length > 0 && (
                          <div className="space-y-2">
                            {currentData.overseasReceiptFiles.map((receipt, idx) => (
                              <div key={idx} className="flex items-center gap-3 p-3 border border-gray-300 rounded-lg bg-gray-50">
                                <img
                                  src={receipt.previewUrl || receipt.url}
                                  alt="海外收件凭证"
                                  className="w-16 h-16 object-cover rounded flex-shrink-0"
                                />
                                <div className="flex-1 min-w-0">
                                  <p className="text-sm text-gray-700 truncate">{receipt.fileName}</p>
                                  <p className="text-xs text-gray-500 mt-1">{receipt.file ? '待上传' : '已上传'}</p>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (receipt.file && receipt.previewUrl) URL.revokeObjectURL(receipt.previewUrl);
                                    updateFormData('overseasReceiptFiles', currentData.overseasReceiptFiles.filter((_, i) => i !== idx));
                                  }}
                                  className="px-3 py-1.5 text-sm text-red-600 hover:bg-red-50 rounded transition-colors flex-shrink-0"
                                >
                                  删除
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                        <label className="flex flex-col items-center justify-center w-full h-32 border-2 border-gray-300 border-dashed rounded-lg cursor-pointer hover:bg-gray-50 transition-colors">
                          <div className="flex flex-col items-center justify-center pt-5 pb-6">
                            <svg className="w-8 h-8 mb-3 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
                            </svg>
                            <p className="mb-2 text-sm text-gray-500">
                              <span className="font-semibold">点击上传</span> 或拖拽图片到此处（可多选）
                            </p>
                            <p className="text-xs text-gray-500">支持 JPG、PNG、GIF、WEBP，每张最大10MB</p>
                          </div>
                          <input
                            type="file"
                            className="hidden"
                            accept="image/jpeg,image/png,image/gif,image/webp"
                            multiple
                            onChange={async (e) => {
                              const files = Array.from(e.target.files || []);
                              if (files.length === 0) return;
                              const allowedTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
                              const newItems: { file: File; previewUrl: string; fileName: string; url: string }[] = [];
                              for (const file of files) {
                                if (file.size > 10 * 1024 * 1024) { toast.error(`${file.name} 超过10MB，已跳过`); continue; }
                                if (!allowedTypes.includes(file.type)) { toast.error(`${file.name} 格式不支持，已跳过`); continue; }
                                try {
                                  const previewUrl = URL.createObjectURL(file);
                                  newItems.push({ file, previewUrl, fileName: file.name, url: previewUrl });
                                } catch { toast.error(`读取 ${file.name} 失败`); }
                              }
                              if (newItems.length > 0) {
                                updateFormData('overseasReceiptFiles', [...currentData.overseasReceiptFiles, ...newItems]);
                              }
                              e.target.value = '';
                            }}
                          />
                        </label>
                      </div>
                    </div>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-6">
                    <h2 className="text-lg font-medium text-gray-900">填写申报信息</h2>
                    <button
                      type="button"
                      onClick={() => toast.info('批量申报功能待实现')}
                      className="px-4 py-2 text-sm border border-gray-300 rounded-lg hover:bg-gray-50 font-medium"
                    >
                      批量申报
                    </button>
                  </div>

                  <div className="overflow-x-auto rounded-lg border border-gray-300 mb-8">
                    <table className="w-full border-collapse">
                      <thead>
                        <tr className="bg-gray-50">
                          <th className="border-b border-r border-gray-300 px-4 py-3 text-sm font-medium text-gray-700 text-center w-16">序号</th>
                          <th className="border-b border-r border-gray-300 px-4 py-3 text-sm font-medium text-gray-700 text-center min-w-[150px]">订柜箱型</th>
                          <th className="border-b border-r border-gray-300 px-4 py-3 text-sm font-medium text-gray-700 text-center w-32">件数</th>
                          <th className="border-b border-r border-gray-300 px-4 py-3 text-sm font-medium text-gray-700 text-center w-32">总重量(kg)</th>
                          <th className="border-b border-r border-gray-300 px-4 py-3 text-sm font-medium text-gray-700 text-center min-w-[150px]">产品名称 <span className="text-red-500">*</span></th>
                          <th className="border-b border-r border-gray-300 px-4 py-3 text-sm font-medium text-gray-700 text-center w-40">应收总价 <span className="text-red-500">*</span></th>
                          <th className="border-b border-r border-gray-300 px-4 py-3 text-sm font-medium text-gray-700 text-center w-40">应付总价 <span className="text-red-500">*</span></th>
                          <th className="border-b border-gray-300 px-4 py-3 text-sm font-medium text-gray-700 text-center w-32">操作</th>
                        </tr>
                      </thead>
                      <tbody className="bg-white">
                        {currentData.containers.map((container, index) => (
                          <tr key={container.id} className="hover:bg-gray-50">
                            <td className="border-b border-r border-gray-300 px-4 py-3 text-center text-sm">{index + 1}</td>
                            
                            <td className="border-b border-r border-gray-300 px-3 py-2">
                              <select
                                value={container.containerType}
                                onChange={(e) => updateContainer(container.id, 'containerType', e.target.value)}
                                className="w-full px-3 py-2 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500"
                              >
                                <option value="20GP">20GP 小柜</option>
                                <option value="40GP">40GP 平柜</option>
                                <option value="40HQ">40HQ 高柜</option>
                                <option value="45HQ">45HQ 超高柜</option>
                                <option value="20OT">20OT 开顶柜</option>
                                <option value="40OT">40OT 开顶柜</option>
                                <option value="20FR">20FR 框架柜</option>
                                <option value="40FR">40FR 框架柜</option>
                                <option value="20RF">20RF 冷藏柜</option>
                                <option value="40RF">40RF 冷藏柜</option>
                              </select>
                            </td>
                            
                            <td className="border-b border-r border-gray-300 px-3 py-2">
                              <input
                                type="number"
                                value={container.quantity}
                                onChange={(e) => updateContainer(container.id, 'quantity', e.target.value)}
                                placeholder="请输入件数"
                                min="1"
                                required
                                className="w-full px-3 py-2 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500 text-center"
                              />
                            </td>
                            
                            <td className="border-b border-r border-gray-300 px-3 py-2">
                              <input
                                type="number"
                                value={container.weight}
                                onChange={(e) => updateContainer(container.id, 'weight', e.target.value)}
                                 placeholder="请输入总重量"
                                min="0.01"
                                step="0.01"
                                required
                                className="w-full px-3 py-2 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500 text-center"
                              />
                            </td>

                            <td className="border-b border-r border-gray-300 px-3 py-2">
                              <input
                                type="text"
                                value={container.productName}
                                onChange={(e) => updateContainer(container.id, 'productName', e.target.value)}
                                placeholder="请输入产品名称"
                                required
                                className="w-full px-3 py-2 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500"
                              />
                            </td>

                             <td className="border-b border-r border-gray-300 px-3 py-2">
                               <div className="flex gap-1">
                                 <select
                                   value={container.receivableCurrency}
                                   onChange={(e) => {
                                     const cur = e.target.value as 'CNY' | 'PHP';
                                     updateFormData('containers', currentData.containers.map(c =>
                                       c.id === container.id ? { ...c, receivableCurrency: cur, cnyUnitPrice: '', phpUnitPrice: '' } : c
                                     ));
                                   }}
                                   className="px-2 py-2 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500 w-16"
                                 >
                                   <option value="CNY">¥</option>
                                   <option value="PHP">₱</option>
                                 </select>
                                 <input
                                   type="number"
                                   placeholder="总价"
                                   value={container.receivableCurrency === 'CNY' ? container.cnyUnitPrice : container.phpUnitPrice}
                                   onChange={(e) => {
                                     updateFormData('containers', currentData.containers.map(c =>
                                       c.id === container.id
                                         ? { ...c,
                                             cnyUnitPrice: c.receivableCurrency === 'CNY' ? e.target.value : '',
                                             phpUnitPrice: c.receivableCurrency === 'PHP' ? e.target.value : '',
                                           }
                                         : c
                                     ));
                                   }}
                                   min="0"
                                   step="0.01"
                                   className="w-full px-3 py-2 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500 text-center"
                                 />
                               </div>
                             </td>

                             <td className="border-b border-r border-gray-300 px-3 py-2">
                               <div className="flex gap-1">
                                 <select
                                   value={container.payableCurrency}
                                   onChange={(e) => {
                                     const cur = e.target.value as 'CNY' | 'PHP';
                                     updateFormData('containers', currentData.containers.map(c =>
                                       c.id === container.id ? { ...c, payableCurrency: cur, channelUnitPricePhp: '', channelUnitPriceCny: '' } : c
                                     ));
                                   }}
                                   className="px-2 py-2 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500 w-16"
                                 >
                                   <option value="CNY">¥</option>
                                   <option value="PHP">₱</option>
                                 </select>
                                 <input
                                   type="number"
                                   placeholder="总价"
                                   value={container.payableCurrency === 'CNY' ? container.channelUnitPriceCny : container.channelUnitPricePhp}
                                   onChange={(e) => {
                                     updateFormData('containers', currentData.containers.map(c =>
                                       c.id === container.id
                                         ? { ...c,
                                             channelUnitPriceCny: c.payableCurrency === 'CNY' ? e.target.value : '',
                                             channelUnitPricePhp: c.payableCurrency === 'PHP' ? e.target.value : '',
                                           }
                                         : c
                                     ));
                                   }}
                                   min="0"
                                   step="0.01"
                                   className="w-full px-3 py-2 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500 text-center"
                                 />
                               </div>
                             </td>
                            
                            <td className="border-b border-gray-300 px-3 py-2">
                              <div className="flex items-center justify-center gap-2">
                                {currentData.containers.length > 1 ? (
                                  <button
                                    type="button"
                                    onClick={() => removeContainer(container.id)}
                                    className="text-sm text-red-600 hover:text-red-700 px-3 py-1 hover:bg-red-50 rounded"
                                  >
                                    删除
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={addContainer}
                                    className="text-sm text-blue-600 hover:text-blue-700 px-3 py-1 hover:bg-blue-50 rounded"
                                  >
                                    增加
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                        
                        {currentData.containers.length > 1 && (
                          <tr>
                            <td colSpan={9} className="border-b border-gray-300 px-4 py-3">
                              <button
                                type="button"
                                onClick={addContainer}
                                className="w-full py-2 text-sm text-blue-600 border border-blue-300 rounded-lg hover:bg-blue-50 font-medium"
                              >
                                + 添加一行
                              </button>
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>

                  <div className="mt-6 p-6 border border-gray-200 rounded-lg">
                    <h3 className="text-base font-medium text-gray-900 mb-4">其他费用</h3>
                    <div className="grid grid-cols-2 gap-6 max-w-2xl">
                      <div className="space-y-2">
                        <label className="block text-sm font-medium text-gray-700">港杂费 (¥)</label>
                        <input
                          type="number"
                          placeholder="0.00"
                          value={currentData.portGateFee}
                          onChange={(e) => updateFormData('portGateFee', e.target.value)}
                          min="0"
                          step="0.01"
                          className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                        />
                      </div>
                      <div className="space-y-2">
                        <label className="block text-sm font-medium text-gray-700">拖车费 (¥)</label>
                        <input
                          type="number"
                          placeholder="0.00"
                          value={currentData.truckingFee}
                          onChange={(e) => updateFormData('truckingFee', e.target.value)}
                          min="0"
                          step="0.01"
                          className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                        />
                      </div>
                       <div className="space-y-2">
                        <label className="block text-sm font-medium text-gray-700">报关产地证费 (¥)</label>
                        <input
                          type="number"
                          placeholder="0.00"
                          value={currentData.customsCertFee}
                          onChange={(e) => updateFormData('customsCertFee', e.target.value)}
                          min="0"
                          step="0.01"
                          className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                        />
                      </div>
                       <div className="space-y-2">
                         <label className="block text-sm font-medium text-gray-700">订舱费用 ($)</label>
                         <input
                           type="number"
                           placeholder="0.00"
                           value={currentData.bookingFee}
                           onChange={(e) => updateFormData('bookingFee', e.target.value)}
                           min="0"
                           step="0.01"
                           className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                         />
                       </div>
                       <div className="space-y-2">
                         <label className="block text-sm font-medium text-gray-700">THC超支/堆箱费 (₱)</label>
                         <input
                           type="number"
                           placeholder="0.00"
                           value={currentData.thcOverstayFee}
                           onChange={(e) => updateFormData('thcOverstayFee', e.target.value)}
                           min="0"
                           step="0.01"
                           className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                         />
                       </div>
                     </div>
                   </div>

                  {(() => {
                    const containers = currentData.containers;
                    const receivableUsePhp = containers[0]?.receivableCurrency === 'PHP';
                    const payableUsePhp = containers[0]?.payableCurrency === 'PHP';
                    const baseReceivable = containers.reduce((sum, c) => {
                      return sum + (c.receivableCurrency === 'PHP' ? (parseFloat(c.phpUnitPrice) || 0) : (parseFloat(c.cnyUnitPrice) || 0));
                    }, 0);
                    const basePayable = containers.reduce((sum, c) => {
                      return sum + (c.payableCurrency === 'PHP' ? (parseFloat(c.channelUnitPricePhp) || 0) : (parseFloat(c.channelUnitPriceCny) || 0));
                    }, 0);
                     const portGateFee = parseFloat(currentData.portGateFee) || 0;
                     const truckingFee = parseFloat(currentData.truckingFee) || 0;
                     const customsCertFee = parseFloat(currentData.customsCertFee) || 0;
                     const bookingFee = parseFloat(currentData.bookingFee) || 0;
                     const thcOverstayFee = parseFloat(currentData.thcOverstayFee) || 0;
                     const totalOtherCny = portGateFee + truckingFee + customsCertFee;
                     const totalOther = totalOtherCny + bookingFee + thcOverstayFee;
                     const receivableSymbol = receivableUsePhp ? '₱' : '¥';
                     const payableSymbol = payableUsePhp ? '₱' : '¥';
                     const finalReceivable = baseReceivable + (receivableUsePhp ? thcOverstayFee : totalOtherCny);
                     const finalPayable = basePayable + (payableUsePhp ? thcOverstayFee : totalOtherCny);
                     return (
                       <div className="mt-4 p-4 bg-blue-50 border border-blue-200 rounded-lg">
                         <div className="grid grid-cols-3 gap-6 text-sm">
                           <div>
                             <span className="text-gray-500">应收总价（含其他费用）</span>
                             <p className="text-lg font-semibold text-blue-600 mt-1">
                               {finalReceivable > 0 || (!receivableUsePhp && totalOtherCny > 0)
                                 ? [
                                     `${receivableSymbol}${finalReceivable.toFixed(2)}`,
                                     !receivableUsePhp && thcOverstayFee > 0 ? `₱${thcOverstayFee.toFixed(2)}` : '',
                                     totalOtherCny > 0 && receivableUsePhp ? `¥${totalOtherCny.toFixed(2)}` : '',
                                     bookingFee > 0 ? `$${bookingFee.toFixed(2)}` : '',
                                   ].filter(Boolean).join(' + ')
                                 : (bookingFee > 0 ? `$${bookingFee.toFixed(2)}` : '-')}
                             </p>
                           </div>
                           <div>
                             <span className="text-gray-500">应付总价（含其他费用）</span>
                             <p className="text-lg font-semibold text-orange-600 mt-1">
                               {finalPayable > 0 || (!payableUsePhp && totalOtherCny > 0)
                                 ? [
                                     `${payableSymbol}${finalPayable.toFixed(2)}`,
                                     !payableUsePhp && thcOverstayFee > 0 ? `₱${thcOverstayFee.toFixed(2)}` : '',
                                     totalOtherCny > 0 && payableUsePhp ? `¥${totalOtherCny.toFixed(2)}` : '',
                                     bookingFee > 0 ? `$${bookingFee.toFixed(2)}` : '',
                                   ].filter(Boolean).join(' + ')
                                 : (bookingFee > 0 ? `$${bookingFee.toFixed(2)}` : '-')}
                             </p>
                           </div>
                           <div>
                             <span className="text-gray-500">其他费用合计</span>
                             <p className="text-lg font-semibold text-gray-700 mt-1">
                               {[
                                 totalOtherCny > 0 ? `¥${totalOtherCny.toFixed(2)}` : '',
                                 bookingFee > 0 ? `$${bookingFee.toFixed(2)}` : '',
                                 thcOverstayFee > 0 ? `₱${thcOverstayFee.toFixed(2)}` : '',
                               ].filter(Boolean).join(' + ') || '-'}
                             </p>
                           </div>
                         </div>
                         {totalOther > 0 && (
                           <div className="mt-3 pt-3 border-t border-blue-200 text-sm text-gray-500 flex flex-wrap gap-4">
                             {portGateFee > 0 && <span>港杂费：¥{portGateFee.toFixed(2)}</span>}
                             {truckingFee > 0 && <span>拖车费：¥{truckingFee.toFixed(2)}</span>}
                             {customsCertFee > 0 && <span>报关产地证费：¥{customsCertFee.toFixed(2)}</span>}
                             {bookingFee > 0 && <span>订舱费用：${bookingFee.toFixed(2)}</span>}
                             {thcOverstayFee > 0 && <span>THC超支/堆箱费：₱{thcOverstayFee.toFixed(2)}</span>}
                           </div>
                         )}
                      </div>
                    );
                  })()}

                  {submitError && (
                    <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-lg text-red-700">
                      {submitError}
                    </div>
                  )}
                  
                  <div className="flex gap-4 mt-8">
                    <button
                      type="submit"
                      disabled={isSubmitting}
                      className="px-8 py-2.5 bg-blue-500 text-white rounded-lg hover:bg-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-500 font-medium disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
                    >
                      {isSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
                      {isSubmitting ? '提交中...' : '提 交'}
                    </button>
                    <button
                      type="button"
                      onClick={handleReset}
                      disabled={isSubmitting}
                      className="px-8 py-2.5 border border-gray-300 rounded-lg hover:bg-gray-50 font-medium disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      取消
                    </button>
                  </div>
                </div>
              </div>
            ) : currentTabType === 'batch' ? (
              <div className="px-8 py-8">
                <h2 className="text-lg font-medium text-gray-900 mb-6">运输信息</h2>
                
                <div className="bg-blue-50 border border-blue-200 rounded-lg p-6 mb-6">
                  <p className="text-sm text-gray-700 mb-3">
                    1、请下载
                    <a href="/xls/input_demo.xls" className="text-blue-600 hover:underline mx-1 font-medium">
                      《申报模板》
                    </a>
                    ，按模板格式填写相关资料；
                  </p>
                  <a
                    href="/xls/input_demo.xls"
                    download
                    className="inline-flex items-center gap-2 px-4 py-2 bg-blue-500 text-white rounded-md hover:bg-blue-600 text-sm font-medium"
                  >
                    <Download className="w-4 h-4" />
                    下载模板
                  </a>
                  <p className="text-sm text-gray-700 mt-4">
                    2. 上传填写好的文件，上传说明：正确选择要上传的文件，上传成功后，可以对上传的单号进行修改。
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                  <div className="space-y-2">
                    <label className="block text-sm font-medium text-gray-700">
                      <span className="text-red-500">*</span>渠道
                    </label>
                    <select
                      value={currentData.warehouse}
                      onChange={(e) => updateFormData('warehouse', e.target.value)}
                      className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                    >
                      <option value="">请选择渠道</option>
                      <option value="yiwu">义乌</option>
                      <option value="longyan">龙岩</option>
                      <option value="guangzhou">广州</option>
                    </select>
                  </div>

                  <div className="space-y-2">
                    <label className="block text-sm font-medium text-gray-700">
                      <span className="text-red-500">*</span>目的地
                    </label>
                    <select
                      value={currentData.destination}
                      onChange={(e) => updateFormData('destination', e.target.value)}
                      className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                    >
                      <option value="">请选择目的地</option>
                      <option value="vietnam">越南</option>
                      <option value="thailand">泰国</option>
                      <option value="malaysia">马来西亚</option>
                      <option value="singapore">新加坡</option>
                      <option value="indonesia">印度尼西亚</option>
                      <option value="philippines">菲律宾</option>
                      <option value="myanmar">缅甸</option>
                      <option value="cambodia">柬埔寨</option>
                      <option value="laos">老挝</option>
                      <option value="brunei">文莱</option>
                    </select>
                  </div>

                </div>

                <div className="flex gap-4 mt-8">
                  <button
                    type="submit"
                    className="px-8 py-2.5 bg-blue-500 text-white rounded-lg hover:bg-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-500 font-medium"
                  >
                    提 交
                  </button>
                  <button
                    type="button"
                    onClick={handleReset}
                    className="px-8 py-2.5 border border-gray-300 rounded-lg hover:bg-gray-50 font-medium"
                  >
                    重置表单
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="px-8 py-8 border-b">
                  <h2 className="text-lg font-medium text-gray-900 mb-6">添加运输信息</h2>
                  
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
                  <div className="space-y-2">
                    <label className="block text-sm font-medium text-gray-700">
                      <span className="text-red-500">*</span>渠道
                    </label>
                    <select
                      value={currentData.warehouse}
                      onChange={(e) => updateFormData('warehouse', e.target.value)}
                      className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                    >
                      <option value="">请选择渠道</option>
                      <option value="yiwu">义乌</option>
                      <option value="longyan">龙岩</option>
                      <option value="guangzhou">广州</option>
                    </select>
                  </div>

                   <div className="space-y-2">
                     <label className="block text-sm font-medium text-gray-700">
                       <span className="text-red-500">*</span>目的地
                     </label>
                     <select
                       value={currentData.destination}
                       onChange={(e) => { updateFormData('destination', e.target.value); updateFormData('destinationPort', ''); }}
                       className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                     >
                       <option value="">请选择目的地</option>
                       <option value="vietnam">越南</option>
                       <option value="thailand">泰国</option>
                       <option value="malaysia">马来西亚</option>
                       <option value="singapore">新加坡</option>
                       <option value="indonesia">印度尼西亚</option>
                       <option value="philippines">菲律宾</option>
                       <option value="myanmar">缅甸</option>
                       <option value="cambodia">柬埔寨</option>
                       <option value="laos">老挝</option>
                       <option value="brunei">文莱</option>
                     </select>
                   </div>

                   {currentData.destination && activeTab !== 'AIR' && (
                   <div className="space-y-2">
                     <label className="block text-sm font-medium text-gray-700">目的地港口</label>
                     <select
                       value={currentData.destinationPort}
                       onChange={(e) => updateFormData('destinationPort', e.target.value)}
                       className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                     >
                       <option value="">请选择目的地港口</option>
                       {(DESTINATION_PORTS[currentData.destination] || []).map(port => (
                         <option key={port} value={port}>{port}</option>
                       ))}
                     </select>
                   </div>
                   )}

                   <div className="space-y-2">
                     <label className="block text-sm font-medium text-gray-700">备注</label>
                    <input
                      type="text"
                      placeholder="请输入订单备注"
                      value={currentData.note}
                      onChange={(e) => updateFormData('note', e.target.value)}
                      className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                    />
                  </div>

                  {activeTab !== 'AIR' && (
                  <div className="space-y-2">
                    <label className="block text-sm font-medium text-gray-700">船号/航次</label>
                    <input
                      type="text"
                      placeholder="请输入船号/航次"
                      value={currentData.voyageNumber}
                      onChange={(e) => updateFormData('voyageNumber', e.target.value)}
                      className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                    />
                  </div>
                  )}

                  {activeTab === 'AIR' && (
                  <div className="space-y-2">
                    <label className="block text-sm font-medium text-gray-700">运单号</label>
                    <input
                      type="text"
                      placeholder="请输入运单号"
                      value={currentData.airWaybillNumber}
                      onChange={(e) => updateFormData('airWaybillNumber', e.target.value)}
                      className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                    />
                  </div>
                  )}

                  <div className="space-y-2">
                    <label className="block text-sm font-medium text-gray-700">用户唛头</label>
                      <select
                        value={currentData.userMarkId}
                        onChange={(e) => handleUserMarkSelect(e.target.value)}
                        disabled={isLoadingUsers}
                        className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent disabled:bg-gray-100 disabled:cursor-not-allowed"
                      >
                        <option value="">请选择用户唛头</option>
                        {regularUsers.map((user) => (
                          <option key={user.id} value={user.id}>
                            {user.name} ({user.phone})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>

                <div className="px-8 py-8 border-b">
                  <div className="flex items-center justify-between mb-6">
                    <h2 className="text-lg font-medium text-gray-900">填写收件信息</h2>
                    <button
                      type="button"
                      onClick={handleResetRecipientInfo}
                      className="px-4 py-2 text-sm border border-gray-300 rounded-lg hover:bg-gray-50 font-medium"
                    >
                      重置收件信息
                    </button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 mb-6">
                    <div className="space-y-2">
                      <label className="block text-sm font-medium text-gray-700">收件人管理</label>
                      <select
                        value={currentData.recipientContact}
                        onChange={(e) => handleRecipientAddressSelect(e.target.value)}
                        className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                        disabled={isLoadingAddresses}
                      >
                        <option value="">请选择收件人</option>
                        {recipientAddresses.map(addr => (
                          <option key={addr.id} value={addr.id}>
                            {addr.name} - {addr.phone}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="space-y-2">
                      <label className="block text-sm font-medium text-gray-700">收件人</label>
                      <input
                        type="text"
                        placeholder="请输入收件人"
                        value={currentData.recipientName}
                        onChange={(e) => updateFormData('recipientName', e.target.value)}
                        className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                      />
                    </div>

                    <div className="space-y-2">
                      <label className="block text-sm font-medium text-gray-700">公司</label>
                      <input
                        type="text"
                        placeholder="请输入公司名称"
                        value={currentData.recipientCompany}
                        onChange={(e) => updateFormData('recipientCompany', e.target.value)}
                        className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                      />
                    </div>

                    <div className="space-y-2">
                      <label className="block text-sm font-medium text-gray-700">手机号码</label>
                      <input
                        type="text"
                        placeholder="请输入手机号码"
                        value={currentData.recipientPhone}
                        onChange={(e) => updateFormData('recipientPhone', e.target.value)}
                        className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                      />
                    </div>

                    <div className="space-y-2">
                      <label className="block text-sm font-medium text-gray-700">所在地区</label>
                      <select
                        value={currentData.recipientRegion}
                        onChange={(e) => updateFormData('recipientRegion', e.target.value)}
                        className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                      >
                        <option value="">请选择国家</option>
                        <option value="china">中国</option>
                        <option value="hongkong">香港</option>
                        <option value="malaysia">马来西亚</option>
                      </select>
                    </div>

                    <div className="space-y-2 md:col-span-2">
                      <label className="block text-sm font-medium text-gray-700">详细地址</label>
                      <input
                        type="text"
                        placeholder="请输入详细地址"
                        value={currentData.recipientAddress}
                        onChange={(e) => updateFormData('recipientAddress', e.target.value)}
                        className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                      />
                    </div>

                    <div className="space-y-2">
                      <label className="block text-sm font-medium text-gray-700">入库时间</label>
                      <input
                        type="date"
                        value={currentData.recipientReceivedAt}
                        onChange={(e) => updateFormData('recipientReceivedAt', e.target.value)}
                        onClick={(e) => { const el = e.currentTarget; if ('showPicker' in el) (el as HTMLInputElement).showPicker(); }}
                        className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent cursor-pointer"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
                    <div className="space-y-2 md:col-span-2">
                       <label className="block text-sm font-medium text-gray-700">收件凭证</label>
                       <div className="space-y-2">
                         {currentData.receiptFiles.length > 0 && (
                           <div className="space-y-2">
                             {currentData.receiptFiles.map((receipt, idx) => (
                               <div key={idx} className="flex items-center gap-3 p-3 border border-gray-300 rounded-lg bg-gray-50">
                                 <img
                                   src={receipt.previewUrl || receipt.url}
                                   alt="收件凭证"
                                   className="w-16 h-16 object-cover rounded flex-shrink-0"
                                 />
                                 <div className="flex-1 min-w-0">
                                   <p className="text-sm text-gray-700 truncate">{receipt.fileName}</p>
                                   <p className="text-xs text-gray-500 mt-1">{receipt.file ? '待上传' : '已上传'}</p>
                                 </div>
                                 <button
                                   type="button"
                                   onClick={() => {
                                     if (receipt.file && receipt.previewUrl) URL.revokeObjectURL(receipt.previewUrl);
                                     updateFormData('receiptFiles', currentData.receiptFiles.filter((_, i) => i !== idx));
                                   }}
                                   className="px-3 py-1.5 text-sm text-red-600 hover:bg-red-50 rounded transition-colors flex-shrink-0"
                                 >
                                   删除
                                 </button>
                               </div>
                             ))}
                           </div>
                         )}
                         <label className="flex flex-col items-center justify-center w-full h-32 border-2 border-gray-300 border-dashed rounded-lg cursor-pointer hover:bg-gray-50 transition-colors">
                           <div className="flex flex-col items-center justify-center pt-5 pb-6">
                             <svg className="w-8 h-8 mb-3 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                               <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
                             </svg>
                             <p className="mb-2 text-sm text-gray-500">
                               <span className="font-semibold">点击上传</span> 或拖拽图片到此处（可多选）
                             </p>
                             <p className="text-xs text-gray-500">支持 JPG、PNG、GIF、WEBP，每张最大10MB</p>
                           </div>
                           <input
                             type="file"
                             className="hidden"
                             accept="image/jpeg,image/png,image/gif,image/webp"
                             multiple
                             onChange={async (e) => {
                               const files = Array.from(e.target.files || []);
                               if (files.length === 0) return;
                               const allowedTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
                               const newItems: { file: File; previewUrl: string; fileName: string; url: string }[] = [];
                               for (const file of files) {
                                 if (file.size > 10 * 1024 * 1024) { toast.error(`${file.name} 超过10MB，已跳过`); continue; }
                                 if (!allowedTypes.includes(file.type)) { toast.error(`${file.name} 格式不支持，已跳过`); continue; }
                                 try {
                                   const previewUrl = URL.createObjectURL(file);
                                   newItems.push({ file, previewUrl, fileName: file.name, url: previewUrl });
                                 } catch { toast.error(`读取 ${file.name} 失败`); }
                               }
                               if (newItems.length > 0) {
                                 updateFormData('receiptFiles', [...currentData.receiptFiles, ...newItems]);
                               }
                               e.target.value = '';
                             }}
                           />
                         </label>
                       </div>
                     </div>
                  </div>
                </div>

                <div className="px-8 py-8 border-b">
                  <div className="flex items-center justify-between mb-6">
                    <h2 className="text-lg font-medium text-gray-900">填写海外收件人信息</h2>
                    <button
                      type="button"
                      onClick={handleResetOverseasInfo}
                      className="px-4 py-2 text-sm border border-gray-300 rounded-lg hover:bg-gray-50 font-medium"
                    >
                      重置海外收件信息
                    </button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
                    <div className="space-y-2">
                      <label className="block text-sm font-medium text-gray-700">海外收件人管理</label>
                      <select
                        value={currentData.overseasContact}
                        onChange={(e) => handleOverseasAddressSelect(e.target.value)}
                        className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                        disabled={isLoadingAddresses}
                      >
                        <option value="">请选择海外收件人</option>
                        {overseasAddresses.map(addr => (
                          <option key={addr.id} value={addr.id}>
                            {addr.name} - {addr.phone}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="space-y-2">
                      <label className="block text-sm font-medium text-gray-700">海外收件人</label>
                      <input
                        type="text"
                        placeholder="请输入海外收件人"
                        value={currentData.overseasName}
                        onChange={(e) => updateFormData('overseasName', e.target.value)}
                        className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                      />
                    </div>

                    <div className="space-y-2">
                      <label className="block text-sm font-medium text-gray-700">公司</label>
                      <input
                        type="text"
                        placeholder="请输入公司名称"
                        value={currentData.overseasCompany}
                        onChange={(e) => updateFormData('overseasCompany', e.target.value)}
                        className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                      />
                    </div>

                    <div className="space-y-2">
                      <label className="block text-sm font-medium text-gray-700">手机号码</label>
                      <input
                        type="text"
                        placeholder="请输入手机号码"
                        value={currentData.overseasPhone}
                        onChange={(e) => updateFormData('overseasPhone', e.target.value)}
                        className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                      />
                    </div>

                    <div className="space-y-2">
                      <label className="block text-sm font-medium text-gray-700">所在地区</label>
                      <select
                        value={currentData.overseasRegion}
                        onChange={(e) => updateFormData('overseasRegion', e.target.value)}
                        className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                      >
                        <option value="">请选择国家/地区</option>
                        <option value="philippines">菲律宾</option>
                        <option value="malaysia">马来西亚</option>
                        <option value="singapore">新加坡</option>
                        <option value="vietnam">越南</option>
                        <option value="thailand">泰国</option>
                        <option value="indonesia">印度尼西亚</option>
                        <option value="usa">美国</option>
                        <option value="canada">加拿大</option>
                        <option value="australia">澳大利亚</option>
                        <option value="uk">英国</option>
                        <option value="germany">德国</option>
                        <option value="france">法国</option>
                        <option value="japan">日本</option>
                        <option value="korea">韩国</option>
                        <option value="hongkong">香港</option>
                        <option value="taiwan">台湾</option>
                      </select>
                    </div>

                    <div className="space-y-2 md:col-span-2">
                      <label className="block text-sm font-medium text-gray-700">详细地址</label>
                      <input
                        type="text"
                        placeholder="请输入详细地址"
                        value={currentData.overseasAddress}
                        onChange={(e) => updateFormData('overseasAddress', e.target.value)}
                        className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                      />
                    </div>

                    <div className="space-y-2">
                      <label className="block text-sm font-medium text-gray-700">海外签收时间</label>
                      <input
                        type="date"
                        value={currentData.overseasReceivedAt}
                        onChange={(e) => updateFormData('overseasReceivedAt', e.target.value)}
                        onClick={(e) => { const el = e.currentTarget; if ('showPicker' in el) (el as HTMLInputElement).showPicker(); }}
                        className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent cursor-pointer"
                      />
                    </div>

                    <div className="space-y-2 md:col-span-2">
                      <label className="block text-sm font-medium text-gray-700">海外收件凭证</label>
                      <div className="space-y-2">
                        {currentData.overseasReceiptFiles.length > 0 && (
                          <div className="space-y-2">
                            {currentData.overseasReceiptFiles.map((receipt, idx) => (
                              <div key={idx} className="flex items-center gap-3 p-3 border border-gray-300 rounded-lg bg-gray-50">
                                <img
                                  src={receipt.previewUrl || receipt.url}
                                  alt="海外收件凭证"
                                  className="w-16 h-16 object-cover rounded flex-shrink-0"
                                />
                                <div className="flex-1 min-w-0">
                                  <p className="text-sm text-gray-700 truncate">{receipt.fileName}</p>
                                  <p className="text-xs text-gray-500 mt-1">{receipt.file ? '待上传' : '已上传'}</p>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (receipt.file && receipt.previewUrl) URL.revokeObjectURL(receipt.previewUrl);
                                    updateFormData('overseasReceiptFiles', currentData.overseasReceiptFiles.filter((_, i) => i !== idx));
                                  }}
                                  className="px-3 py-1.5 text-sm text-red-600 hover:bg-red-50 rounded transition-colors flex-shrink-0"
                                >
                                  删除
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                        <label className="flex flex-col items-center justify-center w-full h-32 border-2 border-gray-300 border-dashed rounded-lg cursor-pointer hover:bg-gray-50 transition-colors">
                          <div className="flex flex-col items-center justify-center pt-5 pb-6">
                            <svg className="w-8 h-8 mb-3 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
                            </svg>
                            <p className="mb-2 text-sm text-gray-500">
                              <span className="font-semibold">点击上传</span> 或拖拽图片到此处（可多选）
                            </p>
                            <p className="text-xs text-gray-500">支持 JPG、PNG、GIF、WEBP，每张最大10MB</p>
                          </div>
                          <input
                            type="file"
                            className="hidden"
                            accept="image/jpeg,image/png,image/gif,image/webp"
                            multiple
                            onChange={async (e) => {
                              const files = Array.from(e.target.files || []);
                              if (files.length === 0) return;
                              const allowedTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
                              const newItems: { file: File; previewUrl: string; fileName: string; url: string }[] = [];
                              for (const file of files) {
                                if (file.size > 10 * 1024 * 1024) { toast.error(`${file.name} 超过10MB，已跳过`); continue; }
                                if (!allowedTypes.includes(file.type)) { toast.error(`${file.name} 格式不支持，已跳过`); continue; }
                                try {
                                  const previewUrl = URL.createObjectURL(file);
                                  newItems.push({ file, previewUrl, fileName: file.name, url: previewUrl });
                                } catch { toast.error(`读取 ${file.name} 失败`); }
                              }
                              if (newItems.length > 0) {
                                updateFormData('overseasReceiptFiles', [...currentData.overseasReceiptFiles, ...newItems]);
                              }
                              e.target.value = '';
                            }}
                          />
                        </label>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="px-8 py-8">
                  <div className="flex items-center justify-between mb-6">
                    <h2 className="text-lg font-medium text-gray-900">填写申报信息</h2>
                    <button
                      type="button"
                      onClick={() => toast.info('批量申报功能待实现')}
                      className="px-4 py-2 text-sm border border-gray-300 rounded-lg hover:bg-gray-50 font-medium"
                    >
                      批量申报
                    </button>
                  </div>

                  <div className="overflow-x-auto rounded-lg border border-gray-300">
                    <table className="w-full border-collapse">
                      <thead>
                        <tr className="bg-gray-50">
                          <th className="border-b border-r border-gray-300 px-4 py-3 text-sm font-medium text-gray-700 text-center w-16">序号</th>
                          <th className="border-b border-r border-gray-300 px-4 py-3 text-sm font-medium text-gray-700 text-center min-w-[140px]">快递单号</th>
                          <th className="border-b border-r border-gray-300 px-4 py-3 text-sm font-medium text-gray-700 text-center min-w-[140px]">品名</th>
                          <th className="border-b border-r border-gray-300 px-4 py-3 text-sm font-medium text-gray-700 text-center w-24">数量 <span className="text-red-500">*</span></th>
                          <th className="border-b border-r border-gray-300 px-4 py-3 text-sm font-medium text-gray-700 text-center w-28">长(cm)</th>
                          <th className="border-b border-r border-gray-300 px-4 py-3 text-sm font-medium text-gray-700 text-center w-28">宽(cm)</th>
                          <th className="border-b border-r border-gray-300 px-4 py-3 text-sm font-medium text-gray-700 text-center w-28">高(cm)</th>
                          <th className="border-b border-r border-gray-300 px-4 py-3 text-sm font-medium text-gray-700 text-center w-32">体积(m³)</th>
                          <th className="border-b border-r border-gray-300 px-4 py-3 text-sm font-medium text-gray-700 text-center w-28">单件重量(kg)</th>
                           <th className="border-b border-r border-gray-300 px-4 py-3 text-sm font-medium text-gray-700 text-center w-40">应收单价</th>
                           <th className="border-b border-r border-gray-300 px-4 py-3 text-sm font-medium text-gray-700 text-center w-40">应付单价</th>
                           <th className="border-b border-gray-300 px-4 py-3 text-sm font-medium text-gray-700 text-center w-24">操作</th>
                        </tr>
                      </thead>
                      <tbody className="bg-white">
                        {currentData.packages.map((pkg, index) => (
                          <tr key={pkg.id} className="hover:bg-gray-50">
                            <td className="border-b border-r border-gray-300 px-4 py-3 text-center text-sm">{index + 1}</td>
                            
                            <td className="border-b border-r border-gray-300 px-3 py-2">
                              <input
                                type="text"
                                placeholder="请输入快递单号"
                                value={pkg.trackingNumber}
                                onChange={(e) => updatePackage(pkg.id, 'trackingNumber', e.target.value)}
                                className="w-full px-3 py-2 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500"
                              />
                            </td>
                            
                            <td className="border-b border-r border-gray-300 px-3 py-2">
                              <input
                                type="text"
                                placeholder="请输入品名"
                                value={pkg.productName}
                                onChange={(e) => updatePackage(pkg.id, 'productName', e.target.value)}
                                className="w-full px-3 py-2 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500"
                              />
                            </td>
                            
                            <td className="border-b border-r border-gray-300 px-3 py-2">
                              <input
                                type="number"
                                placeholder="数量"
                                value={pkg.quantity}
                                onChange={(e) => updatePackage(pkg.id, 'quantity', e.target.value)}
                                min="1"
                                required
                                className="w-full px-3 py-2 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500 text-center"
                              />
                            </td>
                            
                            <td className="border-b border-r border-gray-300 px-3 py-2">
                              <input
                                type="number"
                                placeholder="长"
                                value={pkg.length}
                                onChange={(e) => updatePackage(pkg.id, 'length', e.target.value)}
                                className="w-full px-3 py-2 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500"
                              />
                            </td>
                            
                            <td className="border-b border-r border-gray-300 px-3 py-2">
                              <input
                                type="number"
                                placeholder="宽"
                                value={pkg.width}
                                onChange={(e) => updatePackage(pkg.id, 'width', e.target.value)}
                                className="w-full px-3 py-2 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500"
                              />
                            </td>
                            
                            <td className="border-b border-r border-gray-300 px-3 py-2">
                              <input
                                type="number"
                                placeholder="高"
                                value={pkg.height}
                                onChange={(e) => updatePackage(pkg.id, 'height', e.target.value)}
                                className="w-full px-3 py-2 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500"
                              />
                            </td>

                            <td className="border-b border-r border-gray-300 px-3 py-2 text-center text-sm text-gray-700 bg-gray-50">
                              {pkg.length && pkg.width && pkg.height && pkg.quantity
                                ? (parseFloat(pkg.length) * parseFloat(pkg.width) * parseFloat(pkg.height) / 1_000_000 * parseInt(pkg.quantity)).toFixed(4)
                                : '-'}
                            </td>
                            
                            <td className="border-b border-r border-gray-300 px-3 py-2">
                              <input
                                type="number"
                                 placeholder="单件重量"
                                value={pkg.weight}
                                onChange={(e) => updatePackage(pkg.id, 'weight', e.target.value)}
                                className="w-full px-3 py-2 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500"
                              />
                            </td>
                            
                             <td className="border-b border-r border-gray-300 px-3 py-2">
                               <div className="flex gap-1">
                                 <select
                                   value={pkg.receivableCurrency}
                                   onChange={(e) => {
                                     const cur = e.target.value as 'CNY' | 'PHP';
                                     updatePackageFields(pkg.id, { receivableCurrency: cur, cnyUnitPrice: '', phpUnitPrice: '' });
                                   }}
                                   className="px-2 py-2 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500 w-16"
                                 >
                                   <option value="CNY">¥</option>
                                   <option value="PHP">₱</option>
                                 </select>
                                 <input
                                   type="number"
                                   placeholder="单价"
                                   value={pkg.receivableCurrency === 'CNY' ? pkg.cnyUnitPrice : pkg.phpUnitPrice}
                                   onChange={(e) => {
                                     if (pkg.receivableCurrency === 'CNY') {
                                       updatePackage(pkg.id, 'cnyUnitPrice', e.target.value);
                                     } else {
                                       updatePackage(pkg.id, 'phpUnitPrice', e.target.value);
                                     }
                                   }}
                                   className="w-full px-3 py-2 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500"
                                 />
                               </div>
                             </td>

                             <td className="border-b border-r border-gray-300 px-3 py-2">
                               <div className="flex gap-1">
                                 <select
                                   value={pkg.payableCurrency}
                                   onChange={(e) => {
                                     const cur = e.target.value as 'CNY' | 'PHP';
                                     updatePackageFields(pkg.id, { payableCurrency: cur, channelUnitPricePhp: '', channelUnitPriceCny: '' });
                                   }}
                                   className="px-2 py-2 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500 w-16"
                                 >
                                   <option value="CNY">¥</option>
                                   <option value="PHP">₱</option>
                                 </select>
                                 <input
                                   type="number"
                                   placeholder="单价"
                                   value={pkg.payableCurrency === 'CNY' ? pkg.channelUnitPriceCny : pkg.channelUnitPricePhp}
                                   onChange={(e) => {
                                     if (pkg.payableCurrency === 'CNY') {
                                       updatePackage(pkg.id, 'channelUnitPriceCny', e.target.value);
                                     } else {
                                       updatePackage(pkg.id, 'channelUnitPricePhp', e.target.value);
                                     }
                                   }}
                                   className="w-full px-3 py-2 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500"
                                 />
                               </div>
                             </td>
                            
                            <td className="border-b border-gray-300 px-3 py-2">
                              {currentData.packages.length > 1 ? (
                                <button
                                  type="button"
                                  onClick={() => removePackage(pkg.id)}
                                  className="text-sm text-red-600 hover:text-red-700 px-3 py-1 hover:bg-red-50 rounded"
                                >
                                  删除
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={addPackage}
                                  className="text-sm text-blue-600 hover:text-blue-700 px-3 py-1 hover:bg-blue-50 rounded"
                                >
                                  添加
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                        
                        {currentData.packages.length > 1 && (
                        <tr>
                          <td colSpan={10} className="border-b border-gray-300 px-4 py-3">
                              <button
                                type="button"
                                onClick={addPackage}
                                className="w-full py-2 text-sm text-blue-600 border border-blue-300 rounded-lg hover:bg-blue-50 font-medium"
                              >
                                + 添加一行
                              </button>
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>

                  {activeTab === 'AIR' && (
                    <div className="mt-6 p-6 border border-gray-200 rounded-lg">
                      <h3 className="text-base font-medium text-gray-900 mb-4">其他费用</h3>
                      <div className="grid grid-cols-2 gap-6 max-w-xl">
                        <div className="space-y-2">
                          <label className="block text-sm font-medium text-gray-700">应收叫车费 (¥)</label>
                          <input
                            type="number"
                            placeholder="0.00"
                            value={currentData.carPickupReceivable}
                            onChange={(e) => updateFormData('carPickupReceivable', e.target.value)}
                            min="0"
                            step="0.01"
                            className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                          />
                        </div>
                        <div className="space-y-2">
                          <label className="block text-sm font-medium text-gray-700">应付叫车费 (¥)</label>
                          <input
                            type="number"
                            placeholder="0.00"
                            value={currentData.carPickupActual}
                            onChange={(e) => updateFormData('carPickupActual', e.target.value)}
                            min="0"
                            step="0.01"
                            className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                          />
                        </div>
                      </div>
                    </div>
                  )}

                  {(() => {
                    const pkgs = currentData.packages;
                    const totalPieces = pkgs.reduce((sum, p) => sum + (parseInt(p.quantity) || 0), 0);

                    const calcLine = (p: PackageItem, priceField: 'phpUnitPrice' | 'cnyUnitPrice' | 'channelUnitPricePhp' | 'channelUnitPriceCny') => {
                      const price = parseFloat(p[priceField]);
                      if (!price) return 0;
                      if (activeTab === 'SEA_LCL') {
                        const l = parseFloat(p.length), w = parseFloat(p.width), h = parseFloat(p.height);
                        const qty = parseInt(p.quantity) || 0;
                        if (!l || !w || !h || !qty) return 0;
                        return price * (l * w * h / 1_000_000) * qty;
                      } else {
                        const weight = parseFloat(p.weight);
                        const qty = parseInt(p.quantity) || 0;
                        if (!weight || !qty) return 0;
                        return price * weight * qty;
                      }
                    };

                    const totalReceivable = pkgs.reduce((sum, p) => sum + calcLine(p, p.phpUnitPrice ? 'phpUnitPrice' : 'cnyUnitPrice'), 0);
                    const totalPayable = pkgs.reduce((sum, p) => sum + calcLine(p, p.channelUnitPricePhp ? 'channelUnitPricePhp' : 'channelUnitPriceCny'), 0);

                    const receivableUsePhp = pkgs.some(p => !!p.phpUnitPrice);
                    const payableUsePhp = pkgs.some(p => !!p.channelUnitPricePhp);

                    const receivableSymbol = receivableUsePhp ? '₱' : '¥';
                    const payableSymbol = payableUsePhp ? '₱' : '¥';

                    const totalVolM3 = pkgs.reduce((sum, p) => {
                      const l = parseFloat(p.length), w = parseFloat(p.width), h = parseFloat(p.height);
                      const qty = parseInt(p.quantity) || 0;
                      if (!l || !w || !h || !qty) return sum;
                      return sum + (l * w * h / 1_000_000) * qty;
                    }, 0);

                    const totalWeight = pkgs.reduce((sum, p) => sum + (parseFloat(p.weight) || 0) * (parseInt(p.quantity) || 0), 0);

                    const carPickupReceivable = parseFloat(currentData.carPickupReceivable) || 0;
                    const carPickupActual = parseFloat(currentData.carPickupActual) || 0;

                    return (
                      <div className="mt-4 p-4 bg-blue-50 border border-blue-200 rounded-lg">
                        <div className="grid grid-cols-4 gap-6 text-sm">
                          <div>
                            <span className="text-gray-500">总件数</span>
                            <p className="text-lg font-semibold text-gray-900 mt-1">{totalPieces} 件</p>
                          </div>
                          <div>
                            <span className="text-gray-500">总重量</span>
                            <p className="text-lg font-semibold text-gray-900 mt-1">
                              {totalWeight > 0 ? `${totalWeight.toFixed(2)} kg` : '-'}
                            </p>
                          </div>
                          <div>
                            <span className="text-gray-500">应收总价{activeTab === 'AIR' && carPickupReceivable > 0 ? `（含叫车费 ¥${carPickupReceivable.toFixed(2)}）` : ''}</span>
                            <p className="text-lg font-semibold text-blue-600 mt-1">
                              {totalReceivable > 0 || carPickupReceivable > 0
                                ? `${receivableSymbol}${(totalReceivable + (receivableUsePhp ? 0 : carPickupReceivable)).toFixed(2)}${receivableUsePhp && carPickupReceivable > 0 ? ` + ¥${carPickupReceivable.toFixed(2)}` : ''}`
                                : '-'}
                            </p>
                          </div>
                          <div>
                            <span className="text-gray-500">应付总价{activeTab === 'AIR' && carPickupActual > 0 ? `（含叫车费 ¥${carPickupActual.toFixed(2)}）` : ''}</span>
                            <p className="text-lg font-semibold text-orange-600 mt-1">
                              {totalPayable > 0 || carPickupActual > 0
                                ? `${payableSymbol}${(totalPayable + (payableUsePhp ? 0 : carPickupActual)).toFixed(2)}${payableUsePhp && carPickupActual > 0 ? ` + ¥${carPickupActual.toFixed(2)}` : ''}`
                                : '-'}
                            </p>
                          </div>
                        </div>
                        {activeTab === 'AIR' && totalVolM3 > 0 && (
                          <div className="mt-3 pt-3 border-t border-blue-200 text-sm text-gray-500">
                            总体积：{totalVolM3.toFixed(4)} m³
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  <div className="flex gap-4 mt-8">
                    <button
                      type="submit"
                      className="px-8 py-2.5 bg-blue-500 text-white rounded-lg hover:bg-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-500 font-medium"
                    >
                      提 交
                    </button>
                    <button
                      type="button"
                      onClick={handleReset}
                      className="px-8 py-2.5 border border-gray-300 rounded-lg hover:bg-gray-50 font-medium"
                    >
                      重置
                    </button>
                  </div>
                </div>
              </>
            )}
          </form>
        </div>
      </div>
    </div>
  );
}
