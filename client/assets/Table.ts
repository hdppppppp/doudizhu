import {
    _decorator, Color, Component, EventTouch, Graphics, input, Input, Label,
    native, Node, Sprite, SpriteFrame, sys, UITransform, Vec3, tween, Tween,
} from 'cc';
import { cardAt, cards, cardWidth, check, drag, exercises, gap, start } from './Hand';

const { ccclass, property } = _decorator;
const ink = '#14303D', cream = '#FFF1C6', gold = '#FFCE67';
const labels: Record<string, string> = { S: '♠', H: '♥', D: '♦', C: '♣' };
const tint = (hex: string) => new Color().fromHEX(hex);
const pos = (x: number, y: number) => new Vec3(x - 640, 360 - y, 0);
const handY = 589;
const center = 640;
type Hotspot = { x: number, y: number, width: number, run: () => void };

@ccclass('Table')
export class Table extends Component {
    @property(SpriteFrame) terrace: SpriteFrame | null = null;
    private board!: Node;
    private trick!: Node;
    private title!: Label;
    private previous!: Label;
    private opponentCount!: Label;
    private message!: Label;
    private action!: Label;
    private hintAction!: Label;
    private count!: Label;
    private hand: Node[] = [];
    private selected = new Set<number>();
    private stroke?: { id: number, first: number, before: Set<number> };
    private pending?: { id: number, button: Hotspot };
    private buttons: Hotspot[] = [];
    private round = 0;
    private won = false;

    start() {
        this.board = this.layer(this.node, 'Board', 0, 0, 1280, 720);
        const bg = this.layer(this.board, 'Terrace', 0, 0, 1760, 720);
        const sprite = bg.addComponent(Sprite);
        sprite.sizeMode = Sprite.SizeMode.CUSTOM;
        sprite.spriteFrame = this.terrace;
        this.resize();
        this.node.on(Node.EventType.SIZE_CHANGED, this.resize, this);

        this.text(this.board, '榕下牌局', 124, 48, 38, cream);
        this.badge(270, 49, 70, 36, '#AA372A', '#EFA55F', '练习', 20, cream);
        this.title = this.text(this.board, '', 646, 46, 24, cream);
        this.button(956, 51, 140, '换一题', '#123633', '#D5B47C', cream, () => this.next());
        this.button(1133, 51, 166, '好友房  ›', '#9DEBD1', '#DAFFEB', '#105041', () => {
            if (sys.isNative && sys.os === sys.OS.ANDROID) {
                native.reflection.callStaticMethod('com/cocos/game/RongxiaActivity', 'openRoom', '()V');
            }
        });
        this.badge(center, 166, 404, 62, '#103E37', '#ECB669', '', 0, cream);
        this.text(this.board, '底牌', 503, 165, 21, cream);
        ['2H', 'KC', '6S'].forEach((id, i) => this.card(this.board, id, 584 + i * 47, 165, 40, 53));
        this.text(this.board, '地主', 777, 165, 21, gold);
        this.text(this.board, '阿橘', 144, 337, 27, cream);
        this.opponentCount = this.text(this.board, '', 144, 372, 20, '#C6EAD1');
        this.text(this.board, '白团', 1136, 337, 27, cream);
        this.text(this.board, '电脑  ·  17 张', 1136, 372, 20, '#C6EAD1');

        this.previous = this.text(this.board, '', center, 228, 23, cream);
        this.trick = this.layer(this.board, 'Trick', 0, 0, 1280, 720);
        this.message = this.text(this.board, '', center, 380, 22, cream);
        this.button(410, 444, 192, '重选', '#19564D', '#9EC1A8', cream, () => this.reset());
        this.hintAction = this.button(630, 444, 192, '提示', '#9DEBD1', '#DAFFEB', '#105041', () => this.hint());
        this.action = this.button(863, 444, 218, '出牌', '#FFCE5B', '#FFF3A7', '#733413', () => this.play());
        this.hand = cards.map((c, i) => this.card(this.board, c, start + cardWidth / 2 + gap * i, handY, cardWidth, 154));
        this.badge(86, 690, 104, 35, '#FFD375', '#FFF0AA', '我  地主', 18, '#743805');
        this.count = this.text(this.board, '', 244, 690, 20, cream);
        this.text(this.board, '点按或滑动选牌，滑回可撤销', 648, 690, 19, '#BCE0CD');
        this.text(this.board, '单机练习', 1175, 690, 19, '#BCE0CD');
        this.reset();
        input.on(Input.EventType.TOUCH_START, this.down, this);
        input.on(Input.EventType.TOUCH_MOVE, this.move, this);
        input.on(Input.EventType.TOUCH_END, this.up, this);
        input.on(Input.EventType.TOUCH_CANCEL, this.cancel, this);
        console.log('[Rongxia] ready 20');
    }

    onDestroy() {
        this.node.off(Node.EventType.SIZE_CHANGED, this.resize, this);
        input.off(Input.EventType.TOUCH_START, this.down, this);
        input.off(Input.EventType.TOUCH_MOVE, this.move, this);
        input.off(Input.EventType.TOUCH_END, this.up, this);
        input.off(Input.EventType.TOUCH_CANCEL, this.cancel, this);
    }

    private resize() {
        const view = this.node.getComponent(UITransform)!;
        const scale = Math.min(view.width / 1280, view.height / 720);
        if (scale > 0) this.board.setScale(scale, scale, 1);
    }

    // All game coordinates below use a 1280 x 720 board, with origin at the top left.
    private layer(parent: Node, name: string, x: number, y: number, w: number, h: number): Node {
        const item = new Node(name);
        item.layer = parent.layer;
        item.parent = parent;
        item.addComponent(UITransform).setContentSize(w, h);
        item.setPosition(x, y, 0);
        return item;
    }

    private text(parent: Node, str: string, x: number, y: number, size: number, color: string) {
        const node = this.layer(parent, 'Text', x - 640, 360 - y, 1, 1);
        const label = node.addComponent(Label);
        label.fontSize = size;
        label.lineHeight = Math.ceil(size * 1.25);
        label.isBold = size >= 22;
        label.color = tint(color);
        label.string = str;
        return label;
    }

    private box(parent: Node, x: number, y: number, w: number, h: number, radius: number, fill: string, edge: string) {
        const box = this.layer(parent, 'Panel', x - 640, 360 - y, w, h);
        this.paint(box.addComponent(Graphics), w, h, radius, fill, edge);
        return box;
    }

    private paint(g: Graphics, w: number, h: number, radius: number, fill: string, edge: string, width = 2) {
        g.clear();
        g.fillColor = new Color(0, 15, 19, 76);
        g.roundRect(-w/2, -h/2 - 5, w, h, radius);
        g.fill();
        g.fillColor = tint(fill);
        g.roundRect(-w/2, -h/2, w, h, radius);
        g.fill();
        g.lineWidth = width;
        g.strokeColor = tint(edge);
        g.roundRect(-w/2, -h/2, w, h, radius);
        g.stroke();
    }

    private badge(x: number, y: number, w: number, h: number, fill: string, edge: string, title: string, size: number, color: string) {
        this.box(this.board, x, y, w, h, 11, fill, edge);
        if (title) this.text(this.board, title, x, y, size, color);
    }

    private button(x: number, y: number, width: number, title: string, fill: string, edge: string, color: string, run: () => void) {
        this.buttons.push({ x, y, width, run });
        this.box(this.board, x, y, width, 62, 30, fill, edge);
        return this.text(this.board, title, x, y, 27, color);
    }

    private card(parent: Node, id: string, x: number, y: number, w: number, h: number): Node {
        const node = this.box(parent, x, y, w, h, Math.min(w / 8, 10), '#FFFDF6', '#E3DAC3');
        const suit = id.slice(-1);
        const color = (suit === 'D' || suit === 'H') ? '#BF352D' : ink;
        const size = h > 120 ? 39 : h > 60 ? 29 : 21;
        const x0 = h > 120 ? 640 - w / 2 + 25 : 640;
        this.text(node, id.slice(0, -1), x0, 360 - h / 2 + size * .70, size, color);
        this.text(node, labels[suit], x0, h > 120 ? 356 : 360 + h * .22, size - 2, color);
        return node;
    }

    private showTrick(ids: string[]) {
        this.trick.destroyAllChildren();
        ids.forEach((c, i) => this.card(this.trick, c, center + (i - (ids.length - 1) / 2) * 71, 301, 66, 96));
    }

    private reset() {
        const current = exercises[this.round];
        this.won = false;
        this.title.string = '第 ' + (this.round + 1) + ' / ' + exercises.length + ' 题    ' + current.name;
        this.previous.string = '阿橘出牌';
        this.opponentCount.string = '电脑  ·  ' + (17 - current.lead.length) + ' 张';
        this.action.string = '出牌';
        this.hintAction.string = '提示';
        this.showTrick(current.lead);
        this.select(new Set(), current.tip);
    }

    private next() {
        this.round = (this.round + 1) % exercises.length;
        this.reset();
    }

    private hint() {
        if (this.won) this.reset();
        this.select(new Set(exercises[this.round].hint), '已选好一手牌，点「出牌」试试');
        console.log('[Rongxia] hint ' + this.selected.size);
    }

    private play() {
        if (this.won) { this.next(); return; }
        const result = check(this.selected, this.round);
        this.message.string = result.message;
        if (!result.ok) return;
        this.won = true;
        this.showTrick(Array.from(this.selected).sort((a,b) => a-b).map(i => cards[i]));
        this.previous.string = '我的出牌';
        this.action.string = '下一题';
        this.hintAction.string = '看提示';
        if (sys.isNative && sys.os === sys.OS.ANDROID) {
            native.reflection.callStaticMethod('com/cocos/game/RongxiaActivity', 'confirmPlay', '()V');
        }
        console.log('[Rongxia] passed ' + (this.round + 1));
    }

    private select(next: Set<number>, message: string) {
        this.hand.forEach((card, i) => {
            if (this.selected.has(i) === next.has(i)) return;
            const up = next.has(i);
            this.paint(card.getComponent(Graphics)!, cardWidth, 154, 10,
                up ? '#FFEDBD' : '#FFFDF6', up ? '#FFB93A' : '#E3DAC3', up ? 5 : 2);
            Tween.stopAllByTarget(card);
            tween(card).to(.09, { position: pos(start + cardWidth / 2 + gap * i, handY - (up ? 24 : 0)) }, { easing: 'quadOut' }).start();
        });
        this.selected = next;
        this.count.string = '已选 ' + next.size + ' / 20 张';
        this.message.string = message;
    }

    private point(event: EventTouch) {
        const screen = event.getUILocation();
        const p = this.board.getComponent(UITransform)!.convertToNodeSpaceAR(new Vec3(screen.x, screen.y, 0));
        return { x: p.x + 640, y: 360 - p.y };
    }

    private hit(x: number, y: number) {
        return this.buttons.find(b => Math.abs(b.x - x) <= b.width / 2 && Math.abs(b.y - y) <= 36);
    }

    private down(e: EventTouch) {
        if (this.stroke || this.pending) return;
        const { x, y } = this.point(e);
        const button = this.hit(x, y);
        if (button) { this.pending = { id: e.getID()!, button }; return; }
        const first = cardAt(x);
        if (this.won || first < 0 || y < 487 || y > 669) return;
        this.stroke = { id: e.getID()!, first, before: new Set(this.selected) };
        this.move(e);
    }

    private move(e: EventTouch) {
        if (!this.stroke || e.getID() !== this.stroke.id) return;
        const x = this.point(e).x;
        const last = cardAt(Math.max(start, Math.min(x, 1280 - start - 1)));
        const { before, first } = this.stroke;
        this.select(drag(before, first, last), exercises[this.round].tip);
    }

    private up(e: EventTouch) {
        const { x, y } = this.point(e);
        if (this.pending && this.pending.id === e.getID()) {
            const { button } = this.pending;
            this.pending = undefined;
            if (this.hit(x, y) === button) button.run();
        } else if (this.stroke && this.stroke.id === e.getID()) {
            this.move(e);
            this.stroke = undefined;
            console.log('[Rongxia] selected ' + this.selected.size);
        }
    }

    private cancel(e: EventTouch) {
        if (this.pending && this.pending.id === e.getID()) this.pending = undefined;
        if (this.stroke && this.stroke.id === e.getID()) {
            this.select(this.stroke.before, exercises[this.round].tip);
            this.stroke = undefined;
        }
    }
}
