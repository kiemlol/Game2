import observed from './reference-observations.json' with {type:'json'};
import {randomInt} from 'node:crypto';
/** Authoritative inventory transactions for the independent protocol-28 server.
 * Public food prices/capacities match shipped client rules. Masked gear bonuses
 * use documented independent balance, never claimed as production recovery.
 */
const STOCK = Object.freeze({ bat_com_linh_me: {cost:300}, linh_ke_can:{cost:3000,limit:1}, dan_ngu_hanh:{cost:8000,limit:1} });
const COMMANDS = new Set(['bitich.gacha','talisman.buy','appearance.buy','food.buy','food.eat','item.equip','item.unequip','item.sell','item.discard','item.tayNiem','bag.expand','bag.useItem']);
const MAX_STACK = 9999;
const integer = value => Number.isSafeInteger(value) && value > 0;
const number = value => Number.isFinite(value) ? value : 0;
const fail = why => { throw new Error(why); };
function state(player) {
  const save = player.character.save;
  for (const key of ['bag','bound','equipment','flags','food']) save[key] ||= {};
  return save;
}
function rank(world, id) { return (world.data.realms || []).findIndex(row => row.id === id); }
function capacity(save) { return 90 + Math.min(210, Math.max(0,number(save.flags.oTuiThem)) + Math.max(0,number(save.flags.oTuiVatPham))); }
function add(world, save, id, count, bound = false) {
  if (!world.data.items[id] || !integer(count)) fail('Vật phẩm hoặc số lượng không hợp lệ.');
  if ((save.bag[id] || 0) + count > MAX_STACK) fail('Vượt giới hạn cộng dồn.');
  if (!save.bag[id] && Object.values(save.bag).filter(qty => qty > 0).length >= capacity(save)) fail('Túi đã đầy.');
  save.bag[id] = (save.bag[id] || 0) + count;
  if (bound) save.bound[id] = (save.bound[id] || 0) + count;
}
function remove(save,id,count) {
  if (!integer(count) || !integer(save.bag[id]) || save.bag[id] < count) fail('Không đủ vật phẩm trong túi.');
  save.bag[id] -= count;
  save.bound[id] = Math.max(0,number(save.bound[id])-count);
  if (!save.bag[id]) delete save.bag[id];
  if (!save.bound[id]) delete save.bound[id];
}
function nearby(world,player,ids) {
  const c = player.character;
  return (world.data.maps[c.mapId]?.props || []).some(p => p.type === 'npc' && ids.includes(p.id) && Math.hypot(c.x-(p.tx*32+16),c.y-(p.ty*32+28)) <= Math.max(80,number(p.r)+32));
}
function spend(save,price) {
  if (!Number.isSafeInteger(price) || price < 0 || !Number.isSafeInteger(save.stones) || save.stones < price) fail('Không đủ Linh Thạch.');
  save.stones -= price;
}
function grade(item) { return /Địa/.test(item.grade) ? 8 : /Linh/.test(item.grade) ? 4 : /thượng/.test(item.grade) ? 2 : 1; }
/** Independent fallback only where the shipped client masks a gear number. */
function itemNumbers(item) {
  const out = {};
  for (const [key,value] of Object.entries(item)) if (typeof value === 'number' && Number.isFinite(value)) out[key] = value;
  for(const [key,value] of Object.entries(observed.d[item.id]||{})) if(typeof item[key]==='number'&&Number.isFinite(value)) out[key]=value;
  return out;
}
export function economyNumbers(world,requests) {
  const out = {};
  for (const pair of Array.isArray(requests) ? requests.slice(0,256) : []) {
    if (Array.isArray(pair) && pair[0] === 'd' && Object.hasOwn(world.data.items,pair[1])) out[pair[1]] = itemNumbers(world.data.items[pair[1]]);
  }
  return out;
}
export function getCharacterStats(world,player) {
  const save = state(player);
  // Independent base rules, deliberately not masked realm client fallback values.
  const stats = {hpMax:100,mpMax:100,spMax:30,bpMax:50,atk:8,def:0,reach:76,moveSpeed:140};
  for (const id of Object.values(save.equipment)) {
    const item = world.data.items[id];
    if (!item) continue;
    const n = itemNumbers(item);
    for (const [target,source] of Object.entries({hpMax:'hpBonus',mpMax:'mpBonus',spMax:'spBonus',bpMax:'bpBonus',atk:'atkBonus',def:'resistBonus',reach:'reachBonus',moveSpeed:'moveSpeedBonus'})) stats[target] += number(n[source]);
  }
  return stats;
}
export function tickEconomy(world,player,seconds,now=Date.now()) {
  if (!player.character || player.character.hp <= 0 || !Number.isFinite(seconds) || seconds <= 0) return;
  const save = state(player), c = player.character, stats = getCharacterStats(world,player);
  for (const [id,until] of Object.entries(save.food)) {
    if (!Number.isFinite(until) || until <= now) { delete save.food[id]; player.dirty=true; continue; }
    const food = world.data.items[id]?.food;
    if (!food) continue;
    for (const [key,amount,max] of [['hp',stats.hpMax*number(food.hpPct)/100,stats.hpMax],['mp',number(food.mp),stats.mpMax],['sp',number(food.sp),stats.spMax],['bp',number(food.bp),stats.bpMax]]) {
      const next = Math.min(max,number(c[key])+amount*seconds);
      if (next !== c[key]) {c[key]=next;player.dirty=true;}
    }
  }
}
function canDispose(item) {
  return item && !['bi_tich','tien_te'].includes(item.type) && !String(item.type).includes('nhiem_vu') && !PROTECTED.has(item.id);
}
export async function handleEconomy(world,socket,player,packet) {
  if (packet.op !== 'cmd' || !COMMANDS.has(packet.cmd)) return false;
  if (!player.character) {world.send(socket,{op:'ack',rid:packet.rid,ok:false,why:'Chưa có nhân vật.'});return true;}
  const before = structuredClone(player.character);
  let result = {};
  try {
    const save = state(player), id = packet.itemId, item = Object.hasOwn(world.data.items,id || '') ? world.data.items[id] : null;
    if (player.character.hp <= 0) fail('Nhân vật đang trọng thương.');
    switch (packet.cmd) {
      case 'bitich.gacha': {
        if (!nearby(world,player,['tang_kinh_lao_nhan'])) fail('Cần đứng gần Tàng Kinh Lão Nhân.');
        if (!save.flags.bi_tich_hoan_thanh) fail('Quầy bí tịch chưa mở.');
        const shop = Object.hasOwn(BOOK_SHOPS,packet.poolId || '') ? BOOK_SHOPS[packet.poolId] : null;
        if (!shop) fail('Tủ này chưa có bảng trọng số công khai trên máy chủ độc lập.');
        const n=packet.n;
        if (n!==1 && n!==shop.bulk) fail('Không có gói rút ấy.');
        if (shop.pool.every(row => save.bag[row.id]>0)) fail('Cả tủ sách đã về tay ngươi.');
        const day=Math.floor((Date.now()+25200000)/86400000);
        save.flags.gacha_mien_phi ||= {};
        const free=Boolean(shop.free && n===1 && save.flags.gacha_mien_phi[shop.id]!==day);
        const cost=free ? 0 : n===1 ? shop.cost : shop.bulkCost;
        spend(save,cost);
        if(free)save.flags.gacha_mien_phi[shop.id]=day;
        const draws=[];let refunded=0;
        const total=shop.pool.reduce((sum,row)=>sum+row.weight,0);
        for(let i=0;i<n;i++) {
          let roll=randomInt(total),chosen=shop.pool.at(-1);
          for(const row of shop.pool){roll-=row.weight;if(roll<0){chosen=row;break;}}
          const duplicate=Boolean(save.bag[chosen.id]>0);
          if(duplicate)refunded+=40;else add(world,save,chosen.id,1);
          draws.push({id:chosen.id,dup:duplicate,refund:duplicate?40:0,tui:false});
          const skill=Object.values(world.data.skills).find(def=>def.book===chosen.id || def.item===chosen.id || def.bookId===chosen.id);
          if(skill && !save.flags.phap_thuat_dung)save.flags.phap_thuat_dung=skill.id;
        }
        save.stones+=refunded;
        result={draws,spent:cost,refunded,stones:save.stones,best:draws[0].id,poolId:shop.id,free};break;
      }
      case 'talisman.buy': {
        if (!nearby(world,player,['ba_hang_com'])) fail('Cần đứng gần Hồng Tỷ.');
        const row=Object.hasOwn(TALISMAN_SHOP,packet.id||'') ? TALISMAN_SHOP[packet.id] : null;
        if(!row || ![1,5].includes(packet.n))fail('Quầy không có lá phù hoặc xấp ấy.');
        if(row.minRealm && rank(world,save.realm)<rank(world,row.minRealm))fail('Chưa đủ cảnh giới.');
        spend(save,row.cost*packet.n);add(world,save,row.item,packet.n);
        result={id:packet.id,itemId:row.item,n:packet.n,cost:row.cost*packet.n,stones:save.stones};break;
      }
      case 'appearance.buy': {
        if(!nearby(world,player,['ba_hang_com']))fail('Cần đứng gần Hồng Tỷ.');
        const fields={outfit:'OUTFITS',hair:'HAIRS',hairColor:'HAIR_COLORS',beard:'BEARDS',eyeColor:'EYES',skin:'SKINS',shoes:'SHOES'};
        if(!Object.hasOwn(fields,packet.field||''))fail('Không có loại ngoại hình ấy.');
        const option=(world.data.options[fields[packet.field]]||[]).find(v=>(v.id||v)===packet.value);
        if(!option || (option.gender && option.gender!==player.character.appearance.gender))fail('Mẫu không hợp đạo thể.');
        if(option.requireRealm && rank(world,save.realm)<rank(world,option.requireRealm))fail('Chưa đủ cảnh giới.');
        if(option.requireItem && !save.bag[option.requireItem] && !Object.values(save.equipment).includes(option.requireItem))fail('Thiếu bộ y phục đi kèm.');
        const gear=packet.field==='outfit' && world.data.items[packet.value];
        if(gear) {
          if(save.bag[gear.id] || Object.values(save.equipment).includes(gear.id))fail('Đã có bộ ấy.');
          spend(save,100);add(world,save,gear.id,1);remove(save,gear.id,1);
          const old=save.equipment[gear.slot];if(old)add(world,save,old,1,true);save.equipment[gear.slot]=gear.id;
        }else{
          if(player.character.appearance[packet.field]===packet.value)fail('Đang dùng mẫu ấy rồi.');
          spend(save,100);player.character.appearance[packet.field]=packet.value;
        }
        player.character.appearance[packet.field]=packet.value;
        result={field:packet.field,value:packet.value,cost:100,stones:save.stones,appearance:structuredClone(player.character.appearance)};break;
      }
      case 'food.buy': {
        if (!nearby(world,player,['ba_hang_com'])) fail('Cần đứng gần Hồng Tỷ.');
        const row=STOCK[id], n=packet.n;
        if (!row || ![1,5].includes(n)) fail('Hàng cơm không bán món hoặc số phần này.');
        const day=Math.floor((Date.now()+25200000)/86400000);
        let daily=save.flags.food_mua_ngay;
        if (!daily || daily.ngay !== day) daily={ngay:day,da:{}};
        if (row.limit && number(daily.da[id])+n > row.limit) fail('Hôm nay đã mua đủ phần.');
        spend(save,row.cost*n); add(world,save,id,n);
        daily.da[id]=number(daily.da[id])+n;save.flags.food_mua_ngay=daily;
        result={itemId:id,n,cost:row.cost*n,stones:save.stones};break;
      }
      case 'food.eat': {
        if (!item?.food) fail('Món ấy không ăn được.');
        const f=item.food,now=Date.now();
        if (f.minRealm && rank(world,save.realm)<rank(world,f.minRealm)) fail('Chưa đủ cảnh giới dùng món này.');
        const power = food => 10*number(food.hpPct)+number(food.mp)+number(food.sp)+number(food.bp);
        for (const [other,until] of Object.entries(save.food)) if (other!==id && until>now && world.data.items[other]?.food && power(world.data.items[other].food)>power(f)) fail('Đang dùng món mạnh hơn.');
        const remaining=Math.max(0,number(save.food[id])-now),duration=Math.min(72*3600000,remaining+f.hours*3600000);
        if (duration<=remaining) fail('Còn no, chưa ăn thêm được.');
        remove(save,id,1);save.food={[id]:now+duration};
        result={itemId:id,until:now+duration,hours:f.hours};break;
      }
      case 'item.equip': {
        if (!item?.slot || !Object.hasOwn(save.equipment,item.slot)) fail('Không thể trang bị món này.');
        if (item.requireGender && item.requireGender!==player.character.appearance.gender) fail('Không hợp giới tính.');
        if (item.requireRealm && rank(world,save.realm)<rank(world,item.requireRealm)) fail('Chưa đủ cảnh giới.');
        if (item.requireDao) {
          const dao=save.flags.chinh_dao || save.flags.dao || save.dao;
          if (item.requireDao==='chinh_ma' ? !dao : dao!==item.requireDao) fail('Chưa theo đạo phù hợp.');
        }
        const old=save.equipment[item.slot];remove(save,id,1);
        if (old) add(world,save,old,1,true);
        save.equipment[item.slot]=id;result={equipped:id,unequipped:old||null,slot:item.slot};break;
      }
      case 'item.unequip': {
        const slot=packet.slotId;
        if (!Object.hasOwn(save.equipment,slot || '') || !save.equipment[slot]) fail('Ô trang bị trống.');
        const old=save.equipment[slot];add(world,save,old,1,true);save.equipment[slot]=null;
        result={unequipped:old,slot};break;
      }
      case 'item.sell': {
        if (!canDispose(item)) fail('Không bán được vật phẩm này.');
        const outfit=(world.data.options.OUTFITS||[]).some(v=>(v.id||v)===id);
        const price=outfit ? 0 : Object.hasOwn(SALE,id) ? SALE[id] : grade(item)*(item.slot?3:1);
        if (price<=0) fail('Vật phẩm này không có giá bán.');
        remove(save,id,1);
        if (!Number.isSafeInteger(save.stones+price)) fail('Vượt giới hạn Linh Thạch.');
        save.stones+=price;result={itemId:id,price,stones:save.stones};break;
      }
      case 'item.discard': {
        if (!canDispose(item)) fail('Không được vứt vật phẩm này.');
        const qty=packet.qty===undefined?1:packet.qty;remove(save,id,qty);result={itemId:id,qty};break;
      }
      case 'item.tayNiem': {
        if (!item?.slot || !(save.bound[id]>0)) fail('Trang bị không bị Khóa Thần Niệm.');
        remove(save,'tay_niem_phu',1);save.bound[id]-=1;result={name:item.name,con:save.bound[id]};break;
      }
      case 'bag.expand': {
        const bought=Math.max(0,number(save.flags.oTuiThem));
        if (capacity(save)>=300) fail('Túi đã mở tối đa.');
        const price=Math.round(500*1.1**bought);spend(save,price);save.flags.oTuiThem=bought+1;result={cost:price};break;
      }
      case 'bag.useItem': {
        if (!integer(item?.moTui)) fail('Vật phẩm này không mở rộng túi.');
        const extra=Math.min(item.moTui,300-capacity(save));if(extra<=0)fail('Túi đã mở tối đa.');
        remove(save,id,1);save.flags.oTuiVatPham=number(save.flags.oTuiVatPham)+extra;result={itemId:id,slots:extra};break;
      }
    }
    if (packet.cmd === 'item.equip' && ['truc_kiem','phi_diep'].includes(id)) save.flags['da_trang_bi_'+id] = true;
    if (world.recordEconomyAction) world.recordEconomyAction(player,packet.cmd,{itemId:id,...result});
    const stats=getCharacterStats(world,player);
    for(const key of ['hp','mp','sp','bp'])player.character[key]=Math.min(number(player.character[key]),stats[key+'Max']);
    await world.save(player);
    world.sendState(socket,player,packet.cmd);
    world.send(socket,{op:'ack',rid:packet.rid,ok:true,...result});
  } catch(error) {
    player.character=before;
    world.send(socket,{op:'ack',rid:packet.rid,ok:false,why:error.message || 'Không thể hoàn tất giao dịch.'});
  }
  return true;
}

const SALE = {
    ca_song: 0,
    linh_ngu: 4,
    yeu_cot: 0,
    doc_dang_doc_dich: 0,
    linh_thuy: 0,
    pham_hon: 0,
    oan_hon: 0,
    tu_si_hon: 0,
    thu_hon_3: 0,
    thu_hon_4: 0,
    thu_hon_6: 0,
    am_hon: 0,
    tran_ban_dao_gia: 0,
    tran_ban_ma_dao: 0,
    khoi_loi_bich_moc: 0,
    khoi_loi_huyen_thiet: 0,
    khoi_loi_yeu_cot: 0,
    thi_khoi_thanh: 0,
    thi_khoi_dong: 0,
    thi_khoi_bach: 0,
    linh_ho_xich_diem: 0,
    linh_ho_thien_hoa: 0,
    linh_ho_cuu_duong: 0,
    linh_quy_thach_boi: 0,
    linh_quy_hoang_nham: 0,
    linh_quy_tran_nhac: 0,
    kim_ho_thiet_tich: 0,
    kim_ho_huyen_thiet: 0,
    kim_ho_canh_kim: 0,
    phong_bao_hac_bao: 0,
    phong_bao_u_phong: 0,
    phong_bao_thien_anh: 0,
    thanh_loan_so_loan: 0,
    thanh_loan_bich_vu: 0,
    thanh_loan_thien_vu: 0,
    linh_sung_dan: 0,
    hoa_hinh_thach: 0,
    loi_oa_loi_van: 0,
    loi_oa_tu_dien: 0,
    loi_oa_thien_loi: 0,
    de_hon_thu: 0,
    de_hon_huyen_vien: 0,
    de_hon_cu_vien: 0,
    thuy_xa_phi_thuy: 0,
    thuy_xa_bich_lan: 0,
    thuy_xa_doc_giao: 0,
    linh_noan: 0,
    ruong_khoi_loi: 0,
    ruong_phi_hanh: 0,
    hop_ngoai_trang: 0,
    hop_bi_tich_hau_ky: 0,
    chinh_khi: 0,
    hiep_nghia_lenh: 0,
    tru_ma_lenh: 0,
    ngu_lan: 0,
    vc_moi_ngoc_ha: 0,
    vc_moi_linh_nhi: 0,
    vc_can_ngoc: 0,
    vc_moi_van_khau: 0,
    vc_moi_huyet_tinh: 0,
    vc_moi_long_huong: 0,
    vc_can_long_cot: 0,
    vc_binh_ruou: 0,
    kiem_linh: 0,
    quyen_anh: 0,
    mi_diep: 0,
    mac_tu: 0,
    huyet_hon: 0,
    thuc_kim_trung: 0,
    bo_de_diep: 0,
    huyen_thiet_khoang: 0,
    xich_long_huyet: 4,
    yeu_huyet_cap_4: 6,
    yeu_huyet_cap_6: 10,
    tay_ue_thao: 0,
    linh_tuyen_thuy: 0,
    mang_truc: 0,
    linh_diep: 0,
    huyet_thao: 0,
    thanh_tam_hoa: 8,
    linh_ngoc_diep: 8,
    xich_duong_thao: 8,
    bich_van_diep: 8,
    long_huyet_thao: 8,
    luc_tinh_thach: 30,
    phong_tinh_thach: 2,
    huyet_ngoc_chi: 0,
    ngung_nguyen_dan: 0,
    toai_khong_linh_chi: 0,
    tay_linh_can_dan: 0,
    linh_can_tinh_hoa: 0,
    tay_niem_phu: 0,
    van_hoang_huyet_lan: 0,
    dinh_co_dan_phuong: 0,
    dinh_co_dan: 0,
    van_nien_linh_chi: 0,
    hang_tran_dan_phuong: 0,
    tuyet_linh_thuy: 0,
    huyet_ngung_ngu_hanh: 0,
    huyet_ngung_kim: 0,
    huyet_ngung_moc: 0,
    huyet_ngung_thuy: 0,
    huyet_ngung_hoa: 0,
    huyet_ngung_tho: 0,
    hang_tran_dan: 0,
    phi_diep: 0,
    truc_kiem: 0,
    non_la: 0,
    truc_diep_boi: 0,
    duoc_y_boi: 0,
    hu_anh_phi_hanh: 0,
    van_xich_nhat_tuyen: 0,
  };
const PROTECTED = new Set(["thang_tien_lenh", "phuong_tu_khi_dan", "hop_van_bao", "hop_qua_tan_thu", "hop_y_phuc", "hop_bi_tich_hau_ky", "truc_co_dan", "hoa_kim_thuong", "tong_mon_lenh", "linh_lang_tan_do", "huyet_ngoc_chi", "ngung_nguyen_dan", "dinh_co_dan_phuong", "dinh_co_dan", "hang_tran_dan_phuong", "tuyet_linh_thuy", "huyet_ngung_ngu_hanh", "hang_tran_dan", "huyet_ngung_kim", "huyet_ngung_moc", "huyet_ngung_thuy", "huyet_ngung_hoa", "huyet_ngung_tho"]);

const BOOK_SHOPS = {
  "so_cap": {
    "id": "so_cap",
    "label": "Tàng Kinh Sơ Cấp",
    "cost": 100,
    "bulk": 10,
    "bulkCost": 1000,
    "totalWeight": 2120,
    "free": true,
    "pool": [
      {
        "id": "bi_tich_dan_linh",
        "weight": 100,
        "tier": "Nền tảng"
      },
      {
        "id": "bi_tich_hoa_cau",
        "weight": 150,
        "tier": "Chủ động"
      },
      {
        "id": "bi_tich_phong_nhan",
        "weight": 150,
        "tier": "Chủ động"
      },
      {
        "id": "bi_tich_bang_thau",
        "weight": 150,
        "tier": "Chủ động"
      },
      {
        "id": "bi_tich_dia_thich",
        "weight": 150,
        "tier": "Chủ động"
      },
      {
        "id": "bi_tich_so_xich_chan",
        "weight": 150,
        "tier": "Chủ động"
      },
      {
        "id": "bi_tich_kim_mang",
        "weight": 150,
        "tier": "Chủ động"
      },
      {
        "id": "bi_tich_thanh_dang",
        "weight": 150,
        "tier": "Chủ động"
      },
      {
        "id": "bi_tich_thuy_tien",
        "weight": 150,
        "tier": "Chủ động"
      },
      {
        "id": "bi_tich_loi_xa",
        "weight": 150,
        "tier": "Chủ động"
      },
      {
        "id": "bi_tich_ngu_kiem_thuat",
        "weight": 150,
        "tier": "Chủ động"
      },
      {
        "id": "bi_tich_dinh_than",
        "weight": 150,
        "tier": "Chủ động"
      },
      {
        "id": "bi_tich_kim_chung_trao",
        "weight": 150,
        "tier": "Chủ động"
      },
      {
        "id": "bi_tich_su_tu_hong",
        "weight": 150,
        "tier": "Chủ động"
      },
      {
        "id": "bi_tich_loi_chuong",
        "weight": 70,
        "tier": "Cấp trung"
      }
    ]
  },
  "trung_cap": {
    "id": "trung_cap",
    "label": "Tàng Kinh Trung Cấp",
    "cost": 1000,
    "bulk": 10,
    "bulkCost": 10000,
    "totalWeight": 1000,
    "pool": [
      {
        "id": "bi_tich_loi_chuong",
        "weight": 220,
        "tier": "Trung cấp"
      },
      {
        "id": "bi_tich_ngu_kiem_sat",
        "weight": 165,
        "tier": "Trung cấp"
      },
      {
        "id": "bi_tich_huyet_kiem_tran",
        "weight": 165,
        "tier": "Trung cấp"
      },
      {
        "id": "bi_tich_cuu_huyet_tran",
        "weight": 70,
        "tier": "Trung cấp"
      },
      {
        "id": "bi_tich_bang_kiem_tran",
        "weight": 70,
        "tier": "Trung cấp"
      },
      {
        "id": "bi_tich_tien_vu",
        "weight": 60,
        "tier": "Khá"
      },
      {
        "id": "bi_tich_anh_ky_phu",
        "weight": 60,
        "tier": "Khá"
      },
      {
        "id": "bi_tich_thanh_lam_kiem_tru",
        "weight": 50,
        "tier": "Hiếm"
      },
      {
        "id": "bi_tich_kim_thuong_giang_the",
        "weight": 50,
        "tier": "Hiếm"
      },
      {
        "id": "bi_tich_bang_kiem_luan",
        "weight": 45,
        "tier": "Hiếm"
      },
      {
        "id": "bi_tich_tram_ma",
        "weight": 45,
        "tier": "Hiếm"
      }
    ]
  },
  "bi_dong": {
    "id": "bi_dong",
    "label": "Tàng Kinh Bị Động",
    "cost": 500,
    "bulk": 10,
    "bulkCost": 5000,
    "totalWeight": 1000,
    "free": true,
    "pool": [
      {
        "id": "bi_tich_kim_quang_chao",
        "weight": 110,
        "tier": "Thường"
      },
      {
        "id": "bi_tich_moc_xuan",
        "weight": 110,
        "tier": "Thường"
      },
      {
        "id": "bi_tich_tu_linh",
        "weight": 100,
        "tier": "Thường"
      },
      {
        "id": "bi_tich_phong_hanh",
        "weight": 100,
        "tier": "Thường"
      },
      {
        "id": "bi_tich_bang_tam",
        "weight": 100,
        "tier": "Thường"
      },
      {
        "id": "bi_tich_moc_sinh",
        "weight": 100,
        "tier": "Thường"
      },
      {
        "id": "bi_tich_ho_tam",
        "weight": 70,
        "tier": "Khá"
      },
      {
        "id": "bi_tich_kiem_y",
        "weight": 70,
        "tier": "Khá"
      },
      {
        "id": "bi_tich_hoa_mach",
        "weight": 70,
        "tier": "Khá"
      },
      {
        "id": "bi_tich_tinh_tam",
        "weight": 70,
        "tier": "Khá"
      },
      {
        "id": "bi_tich_tho_thuan",
        "weight": 50,
        "tier": "Hiếm"
      },
      {
        "id": "bi_tich_ma_khi",
        "weight": 50,
        "tier": "Hiếm"
      }
    ]
  }
};
const TALISMAN_SHOP = {
  "thanh_tam": {
    "id": "thanh_tam",
    "cost": 50,
    "item": "phu_thanh_tam"
  },
  "toc_hanh": {
    "id": "toc_hanh",
    "cost": 80,
    "item": "phu_toc_hanh"
  },
  "han_bang": {
    "id": "han_bang",
    "cost": 120,
    "item": "phu_han_bang"
  },
  "tho_don": {
    "id": "tho_don",
    "cost": 200,
    "item": "phu_tho_don"
  },
  "kim_giap": {
    "id": "kim_giap",
    "cost": 250,
    "item": "phu_kim_giap"
  },
  "hoa_phu": {
    "id": "hoa_phu",
    "cost": 300,
    "item": "phu_hoa"
  },
  "loi_dong": {
    "id": "loi_dong",
    "cost": 500,
    "item": "phu_loi_dong"
  },
  "kim_o": {
    "id": "kim_o",
    "cost": 2000,
    "item": "phu_kim_o",
    "minRealm": "truc_co_1"
  },
  "kim_long": {
    "id": "kim_long",
    "cost": 2000,
    "item": "phu_kim_long",
    "minRealm": "truc_co_1"
  }
};
