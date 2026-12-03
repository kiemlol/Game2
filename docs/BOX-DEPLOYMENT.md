# Cập nhật 03/12/2026

Bản sửa hồi sinh/nhiệm vụ và tối ưu đồng bộ đã qua 127 kiểm thử. Xem [chi tiết đối chiếu và giới hạn phép đo](FIXES-20261203.md). Nhân vật cũ được sửa tương thích mốc hồi sinh và bù quà mốc thiếu mà không cấp lại Linh Thạch.

# Triển khai Box ngày 02/12/2026

Box: config-test (cb-324df77193ca).

- Source: /workspace/tutienpixel-online
- Node.js 24; systemd user service: tutienpixel.service (enabled, tự khởi động lại khi lỗi).
- Game trong trình duyệt Box: http://127.0.0.1:3001/?choi
- Dữ liệu độc lập: /workspace/tutienpixel-online-data/world.json
- Xem màn hình: https://box.simular.ai/box/cb-324df77193ca/live

Cập nhật gameplay ngày 02/12/2026: 102 kiểm thử đã qua trong workspace. Các nhóm shop, nhiệm vụ, skill, bị động, phù chú, tu luyện, sự kiện, rèn/câu cá, tổ đội/Tông Môn, linh sủng, trận pháp và đấu giá đã có xử lý thật trên server. Xem [phạm vi gameplay](GAMEPLAY.md) để phân biệt phần đã làm và phần chưa tương đương game gốc.

Dữ liệu nhân vật được sao lưu trước khi cập nhật; source và hệ thống tài khoản không kết nối server gốc. Các thao tác game/tick được xếp hàng để bảo vệ tiến độ khi có giao dịch đồng thời.
Thử mở Cloudflare quick tunnel bị lỗi network is unreachable khi liên hệ api.trycloudflare.com. Dịch vụ tunnel thử nghiệm đã tắt, không để tự lặp kết nối. Chưa có URL game công khai mới. Sites cũ chưa được cập nhật và vẫn là bản cũ; không dùng Sites cũ để xác nhận backend riêng.

Lệnh quản lý trên Box:

```sh
systemctl --user status tutienpixel.service
systemctl --user restart tutienpixel.service
journalctl --user -u tutienpixel.service -n 50
```

Box có thể ngủ; đây chưa phải cam kết vận hành game công khai 24/7.
