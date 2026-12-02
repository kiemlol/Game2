# Triển khai Box ngày 02/12/2026

Box: config-test (cb-324df77193ca).

- Source: /workspace/tutienpixel-online
- Node.js 24; systemd user service: tutienpixel.service (enabled, tự khởi động lại khi lỗi).
- Game trong trình duyệt Box: http://127.0.0.1:3001/?choi
- Dữ liệu độc lập: /workspace/tutienpixel-online-data/world.json
- Xem màn hình: https://box.simular.ai/box/cb-324df77193ca/live

Kiểm thử: 6 kiểm tra client/session/multiplayer/persistence và 1 kiểm tra backend đều qua trên Box. Đã thao tác Chrome thật: đồng ý điều khoản, chơi khách, tạo nhân vật, bỏ qua mở đầu và vào bản đồ Tân Thủ. /health xác nhận protocol 28, independentBackend=true, dataReady=true.

Backend hiện hỗ trợ tài khoản riêng, tạo/lưu nhân vật, di chuyển, bản đồ, chat, chiến đấu cơ bản và một số lệnh vật phẩm. Đây chưa phải backend tương đương toàn bộ server gốc. Lệnh chưa triển khai trả lỗi rõ ràng; các hệ thống nhiệm vụ, shop, kỹ năng, sự kiện và linh sủng cần tiếp tục hoàn thiện logic máy chủ. Các hệ số riêng của server gốc không khôi phục được từ client đã được ghi rõ trong server/world.mjs.

Thử mở Cloudflare quick tunnel bị lỗi network is unreachable khi liên hệ api.trycloudflare.com. Dịch vụ tunnel thử nghiệm đã tắt, không để tự lặp kết nối. Chưa có URL game công khai mới. Sites cũ chưa được cập nhật và vẫn là bản cũ; không dùng Sites cũ để xác nhận backend riêng.

Lệnh quản lý trên Box:

```sh
systemctl --user status tutienpixel.service
systemctl --user restart tutienpixel.service
journalctl --user -u tutienpixel.service -n 50
```

Box có thể ngủ; đây chưa phải cam kết vận hành game công khai 24/7.
