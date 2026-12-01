"""매장별 고객 DB. 예약·빈자리 대기·현장 순번·손님 신청이 들어올 때마다 이 매장 명부에 넣거나 이름을 고친다.
다른 매장 명부와는 섞이지 않는다(shop_id로 나뉨)."""


def touch(c, shop_id: int, phone: str, name: str = "") -> None:
    p = "".join(ch for ch in (phone or "") if ch.isdigit())
    if not p:
        return
    c.execute("""insert into customers(shop_id, phone, name) values(%s,%s,%s)
        on conflict (shop_id, phone) do update set name = case when excluded.name <> '' then excluded.name else customers.name end,
        updated_at = now()""", (shop_id, p, (name or "").strip()[:20]))
