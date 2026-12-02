# Gameplay của backend độc lập

Client là bản phát hành công khai ngày 02/12/2026, protocol 28. Backend chạy riêng, dùng tài khoản và dữ liệu riêng trên Box. Không có mã backend hoặc database gốc trong tài nguyên web đã thu hồi; vì vậy đây là bản triển khai lại, chưa thể xác nhận tương đương toàn bộ game gốc.

| Hệ thống | Đã triển khai và kiểm tra |
| --- | --- |
| Shop và hành trang | Mua/ăn đồ ăn và hồi phục thật; trang bị/tháo/bán/vứt; mở túi; mua phù, đổi ngoại hình; rút bí tịch từ các bảng công khai; kiểm tra NPC, giá, số lượng, tiền và điều kiện |
| Nhiệm vụ | Dùng logic Quest công khai trong VM không có mạng; điều kiện, giai đoạn, trả thưởng một lần; hái thuốc, luyện đan, trồng/tưới/thu hoạch; tài nguyên hồi phục; nhiệm vụ hạt giống, hộ tống, hang động, Bí Tịch và Bách Khoa |
| Bản đồ và quái | Dữ liệu sinh quái do bộ TileMap gốc sinh cho 44 map; sát thương, hồi sinh quái, loot nhiệm vụ; vườn cá nhân và phòng đấu tách theo người chơi |
| Kỹ năng | Sở hữu bí tịch, cảnh giới, lựa chọn kỹ năng/bị động; tiêu hao, hồi chiêu, thời gian thi triển, gián đoạn, tầm và đường nhìn; các nhóm sát thương, hồi phục, khiên, khống chế và sát thương theo thời gian; 14 loại bị động có kiểm tra sở hữu, điều kiện, tài nguyên và hồi chiêu |
| Phù chú | Dùng cả 9 loại: hồi Linh Lực, khiên, tốc hành, băng, sét, hoả, lướt có kiểm tra vật cản, Kim Ô và Kim Long; tiêu hao thật và chống dùng lặp |
| Rèn và câu cá | 23 công thức rèn/nâng cấp, nguyên liệu, trang bị cũ và tiền được trừ thật; câu cá dựa vào vị trí, thời gian và kết quả do server quyết định |
| Tổ đội/Tông Môn | Tổ đội tối đa 6 người; mời/duyệt đơn, gia nhập, phân quyền, đóng góp, nâng cấp, chuyển bang chủ, rời/giải tán và chat riêng; dữ liệu Tông Môn lưu trên server |
| Linh sủng | Khai mở, ấp/nở, gọi/thu, cho ăn, tiến hóa, chế độ và đóng góp sát thương; giữ điều kiện cảnh giới của client |
| Trận pháp | Mua trận bàn, dựng/thu hồi 6 trận pháp, tiêu hao và ngân sách duy trì, sát thương/hồi phục/khống chế theo vùng |
| Đấu giá | Trả giá có giữ tiền, hoàn tiền người bị vượt giá, chốt phiên và nhận vật phẩm một lần; đầy túi giữ phần chờ nhận |
| Tu luyện | Tọa thiền, khai linh theo nhiệm vụ, hồi phục, điều kiện đột phá và vật phẩm; hồi sinh có thời gian chờ, giới hạn và bảo hộ |
| Sự kiện | Điểm danh theo ngày Việt Nam, thưởng có điều kiện và chống nhận lặp; lịch Đại Hội, ghi danh, phòng chờ, trận đối luyện và đổi điểm; lịch Tân Niên, pháo hoa, điểm và phần thưởng |
| Lưu trữ | Server quyết định kết quả; lưu tài khoản/nhân vật trên Box; các thao tác game và tick được xếp hàng để tránh ghi đè tiến độ khi đồng thời mua đồ, nhận thưởng và chiến đấu |

## Phân biệt dữ liệu gốc và quy tắc riêng

Các điều kiện nhiệm vụ, NPC, công thức công khai và hình dạng packet được đối chiếu từ client. Bảng sinh quái được xuất từ bộ biên dịch TileMap của chính client. Bản snapshot dùng cho Quest được kiểm tra SHA-256 trước khi thực thi và không chạy DOM, timer hoặc mạng.

Các hệ số bị che bằng `so_kin` không phải số gốc đã khôi phục. Sát thương cơ bản, một số hệ số skill/bị động, tỉ lệ né và tỉ lệ loot nhiệm vụ dùng quy tắc được ghi ngay trong các module backend. Loot nhiệm vụ bị ẩn dùng một nguyên liệu cho mỗi lần hạ đúng loại quái hợp lệ. Danh mục đấu giá NPC hàng ngày là lựa chọn riêng của server mới (bí tịch Hoả Cầu, Trúc Kiếm, Thanh Tâm Phù); dữ liệu các phiên đấu giá của server gốc không được khôi phục. Không tự mở nội dung bị khóa trong client, gồm Kết Đan/Hắc Sát Giáo và sự kiện chưa tới lịch.

## Phạm vi còn thiếu

Chưa có đầy đủ công thành, lãnh thổ, nhiệm vụ bang, các bí cảnh và chiến trường chuyên biệt. Linh sủng đang tấn công hỗ trợ; các hành vi di truyền/chuyên biệt chưa được khôi phục. Trận pháp chưa có lõi bị phá hoặc kết giới Tứ Tượng chặn đường/PvP. Đại Hội hiện dùng đối thủ đối luyện mô phỏng; chưa có giải loại trực tiếp nhiều người, 3v3 hoặc xem trận khác. Kỹ năng đang dùng các nhóm hiệu ứng; các tương tác riêng của từng chiêu, tổ hợp kỹ năng và PvP chưa hoàn toàn tương đương bản gốc. Không tạo lại bảng xếp hạng hay kết quả sự kiện lịch sử của server gốc.

Các lệnh ngoài phạm vi trả lỗi cụ thể, không báo thành công giả. Dữ liệu người chơi cũ của game gốc không được tự nhập sang thế giới riêng.
