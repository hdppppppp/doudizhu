import { Color, Label, Node, UIOpacity } from 'cc';
import { player } from './Live';
import { amount, belowEntryMinimum, settlementRows } from './TablePresentation';
import type { TableView } from './Live';
import type { Control, Draw } from './LiveHud';

const ink = '#27466E', muted = '#52749A';

export class TableSettlement {
    readonly root: Node;
    private title: Label;
    private winTitle?: Node;
    private loseTitle?: Node;
    private winGlow?: Node;
    private loseGlow?: Node;
    private subtitle: Label;
    private resultTitle = '';
    private progress = '';
    private changeTitle: Label;
    private change: Label;
    private balance: Label;
    private columns: Label[];
    private rows: Label[][];
    private rowRoles: { landlord?: Node, farmer?: Node, capped?: Node, status: Label }[];
    private note: Label;
    private next: Label;
    private gameId = '';
    private dismissed = false;

    constructor(root: Node, draw: Draw, run: (action: Control) => void) {
        this.root = root;
        if (!draw.image?.('settlementBg', 640, 360, 1680, 720))
            draw.box(640, 360, 1440, 820, 0, '#10274E', '#10274E').addComponent(UIOpacity).opacity = 224;
        this.winGlow = draw.image?.('winGlow', 640, 94, 420, 222);
        this.loseGlow = draw.image?.('loseGlow', 640, 94, 360, 222);
        this.winTitle = draw.image?.('winTitle', 640, 72, 224, 124);
        this.loseTitle = draw.image?.('loseTitle', 640, 72, 224, 124);
        this.title = draw.text('', 640, 78, 64, '#FFDD80');
        this.subtitle = draw.text('', 640, 153, 21, '#FFFFFF');
        draw.box(640, 366, 1056, 384, 20, '#E9F3FF', '#FFFFFF');
        this.changeTitle = draw.text('', 278, 218, 22, muted);
        this.change = draw.text('', 640, 216, 42, '#C0561C');
        this.balance = draw.text('', 984, 218, 20, muted);
        this.columns = ['玩家 / 身份', '底分', '倍数', '本局得分'].map((text, i) =>
            draw.text(text, [336, 568, 756, 984][i], 280, 21, muted));
        draw.box(640, 344, 1008, 64, 12, '#C5DFFA', '#C5DFFA');
        this.rowRoles = [];
        this.rows = [344, 416, 488].map((y, i) => {
            const avatar = draw.image?.(['avatarSelf', 'avatarLeft', 'avatarRight'][i], 200, y, 48, 48);
            if (avatar) draw.image?.('avatarFrame', 200, y, 50, 50);
            this.rowRoles.push({
                landlord: draw.image?.('landlordHat', 470, y, 32, 27),
                farmer: draw.image?.('farmerHat', 470, y, 28, 32),
                capped: draw.image?.('capped', 1112, y, 44, 28),
                status: draw.text('', 1112, y, 19, '#B35216'),
            });
            return [336, 568, 756, 984].map(x => draw.text('', x, y, 25, ink));
        });
        this.note = draw.text('', 640, 535, 17, muted);
        draw.button(112, 44, 168, '返回大厅', '#19564D', '#9EC1A8', '#F1F7FF', () => run('temp'));
        draw.button(472, 622, 264, '查看牌桌', '#19564D', '#9EC1A8', '#F1F7FF', () => {
            this.dismissed = true;
            root.active = false;
        });
        this.next = draw.button(808, 622, 280, '再来一局', '#FFCE5B', '#FFF3A7', '#733413', () => run('next'));
        root.active = false;
    }

    setProgress(text: string) {
        this.progress = text;
        this.subtitle.string = text || this.resultTitle;
    }

    show(table: TableView, classic: boolean, open = false) {
        const { game: g, economy } = table;
        if (this.gameId !== g.gameId) {
            this.gameId = g.gameId;
            this.dismissed = false;
        }
        if (open) this.dismissed = false;
        this.root.active = g.phase === 'settled' && !this.dismissed;
        if (g.phase !== 'settled') return;
        const delta = economy?.settlement?.delta ?? g.scores[table.mySeat];
        const won = delta > 0;
        if (this.winTitle) this.winTitle.active = won;
        if (this.loseTitle) this.loseTitle.active = delta < 0;
        if (this.winGlow) this.winGlow.active = won;
        if (this.loseGlow) this.loseGlow.active = delta < 0;
        this.title.node.active = !(won ? this.winTitle : delta < 0 ? this.loseTitle : undefined);
        this.title.string = won ? '胜 利' : delta < 0 ? '本局失利' : '本局结束';
        this.title.color = new Color().fromHEX(won ? '#FFDD80' : '#BDE2FF');
        const spring = g.spring === 'spring' ? ' · 春天' : g.spring === 'reverse' ? ' · 反春' : '';
        this.resultTitle = (economy?.name ?? (classic ? '单机斗地主' : table.quick ? '免费经典局' : '好友房')) +
            ' · ' + (g.winner === g.landlord ? '地主获胜' : '农民获胜') + spring;
        this.subtitle.string = this.progress || this.resultTitle;
        this.changeTitle.string = economy ? '我的金豆变化' : '我的本局得分';
        this.change.string = amount(delta, true) + (economy ? ' 金豆' : ' 分');
        this.change.color = new Color().fromHEX(won ? '#B35216' : '#315C9A');
        this.change.fontSize = Math.abs(delta) >= 100000000 ? 30 : 42;
        this.balance.string = economy ? '结算后 ' + amount(economy.settlement?.balanceAfter ?? table.wallet?.balance ?? 0) : '免费对局 · 不扣金豆';
        this.balance.fontSize = economy && this.balance.string.length > 18 ? 16 : 20;
        this.columns[1].string = economy?.openingBalances ? '开局金豆' : economy ? '底注' : '底分';
        this.columns[3].string = economy ? '本局金豆' : '本局得分';
        settlementRows(table).forEach((row, i) => {
            const self = row.seat === table.mySeat;
            const labels = this.rows[i];
            const art = this.rowRoles[i];
            if (art.landlord) art.landlord.active = row.landlord;
            if (art.farmer) art.farmer.active = !row.landlord;
            if (art.capped) art.capped.active = row.capped;
            art.status.string = row.bankrupt ? '破产' : row.capped && !art.capped ? '封顶' : '';
            art.status.color = new Color().fromHEX(row.bankrupt ? '#A13130' : '#B35216');
            labels[0].string = player(table, row.seat) + ' · ' + (row.landlord ? '地主' : '农民');
            labels[0].fontSize = labels[0].string.length > 9 ? 20 : 23;
            labels[1].string = amount(row.opening ?? row.base);
            labels[1].fontSize = labels[1].string.length > 15 ? 12 : labels[1].string.length > 9 ? 17 : 25;
            labels[2].string = amount(row.multiplier);
            labels[2].fontSize = labels[2].string.length > 9 ? 20 : 25;
            labels[3].string = amount(row.delta, true);
            labels[3].fontSize = labels[3].string.length > 11 ? 20 : 28;
            labels.forEach(label => label.color = new Color().fromHEX(self ? '#204D85' : ink));
            labels[3].color = new Color().fromHEX(row.delta > 0 ? '#B35216' : '#315C9A');
        });
        this.note.string = economy?.openingBalances ?
            '底注 ' + amount(economy.baseCoins) + ' 金豆 · 地主计两份 · 赢满开局金豆显示封顶，输光显示破产' : economy ?
            (economy.multiplierCap !== undefined && g.multiplier > economy.multiplierCap ? '原始 ' + amount(g.multiplier) + ' 倍，按 ' + economy.multiplierCap + ' 倍封顶结算。' : '') +
            '地主计双份；电脑展示对应输赢，仅本人金豆入账。' : '地主计双份；本页得分为对局积分，不兑换金豆。';
        this.next.string = belowEntryMinimum(table) ? '余额不足，回大厅' : classic || economy ? '再来一局' : table.quick ? '返回大厅选场' : '返回好友房';
    }
}
