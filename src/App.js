import React, { useState, useEffect, useRef } from 'react';
import cloudbase from '@cloudbase/js-sdk';
import { initFaceModel, extractFaceFeature, compareFace } from './face-utils';
import * as XLSX from 'xlsx';

const TCB_ENV_ID = 'jl22-0gphqidz8b33890e';

// 初始化腾讯云开发
const app = cloudbase.init({
  env: TCB_ENV_ID
});
const auth = app.auth();
const db = app.database();
const _ = db.command;

export default function App() {
  // 全局状态管理
  const [currentUser, setCurrentUser] = useState(null);
  const [currentUserRole, setCurrentUserRole] = useState(null);
  const [currentPage, setCurrentPage] = useState('login');
  const [loading, setLoading] = useState(false);
  const [orgList, setOrgList] = useState([]);
  const [elderlyList, setElderlyList] = useState([]);
  const [checkInRecord, setCheckInRecord] = useState([]);
  const videoRef = useRef(null);
  const streamRef = useRef(null);

  // 页面初始化：加载模型+检查登录状态
  useEffect(() => {
    const init = async () => {
      await initFaceModel();
      // 检查登录状态
      const loginState = await auth.getLoginState();
      if (loginState) {
        setCurrentUser(loginState);
        // 获取用户角色
        const { data } = await db.collection('UserRole').where({ userId: loginState.uid }).get();
        if (data.length > 0) {
          const userRole = data[0];
          setCurrentUserRole(userRole);
          // 严格权限过滤：根据角色加载对应数据
          if (userRole.role === 'super_admin') {
            setCurrentPage('dashboard');
            loadAllOrgList();
            loadAllCheckInRecord();
          } else {
            setCurrentPage('elderly-list');
            loadOrgElderlyList(userRole.orgId);
            loadOrgCheckInRecord(userRole.orgId);
          }
        }
      }
    };
    init();
    // 页面关闭时释放摄像头
    return () => {
      if (streamRef.current) streamRef.current.getTracks().forEach(track => track.stop());
    };
  }, []);

  // ========== 账号登录/退出功能 ==========
  const handleLogin = async (username, password) => {
    setLoading(true);
    try {
      // 用户名密码登录
      const res = await auth.signInWithUsernameAndPassword(username, password);
      setCurrentUser(res);
      // 获取用户角色
      const { data } = await db.collection('UserRole').where({ userId: res.uid }).get();
      if (data.length > 0) {
        const userRole = data[0];
        setCurrentUserRole(userRole);
        // 角色跳转
        if (userRole.role === 'super_admin') {
          setCurrentPage('dashboard');
          loadAllOrgList();
          loadAllCheckInRecord();
        } else {
          setCurrentPage('elderly-list');
          loadOrgElderlyList(userRole.orgId);
          loadOrgCheckInRecord(userRole.orgId);
        }
      }
      alert('登录成功');
    } catch (error) {
      alert('登录失败：' + error.message);
    } finally {
      setLoading(false);
    }
  };

  const handleLogout = async () => {
    await auth.signOut();
    setCurrentUser(null);
    setCurrentUserRole(null);
    setCurrentPage('login');
    closeCamera();
  };

  // ========== 摄像头控制功能 ==========
  const openCamera = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ 
        video: { facingMode: 'user' }, 
        audio: false 
      });
      streamRef.current = stream;
      videoRef.current.srcObject = stream;
      await videoRef.current.play();
    } catch (error) {
      alert('摄像头开启失败，请允许浏览器摄像头权限：' + error.message);
    }
  };

  const closeCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => track.stop());
      videoRef.current.srcObject = null;
    }
  };

  // ========== 超级管理员：全量机构管理 ==========
  // 超级管理员加载全量机构
  const loadAllOrgList = async () => {
    const { data } = await db.collection('Organization').get();
    setOrgList(data);
  };

  // 超级管理员新增机构
  const addOrg = async (orgInfo) => {
    setLoading(true);
    try {
      await db.collection('Organization').add({
        ...orgInfo,
        status: false
      });
      alert('机构添加成功，待审核');
      loadAllOrgList();
    } catch (error) {
      alert('添加失败：' + error.message);
    } finally {
      setLoading(false);
    }
  };

  // 超级管理员审核机构
  const approveOrg = async (orgId) => {
    await db.collection('Organization').doc(orgId).update({
      status: true
    });
    alert('机构审核通过');
    loadAllOrgList();
  };

  // 超级管理员创建机构管理员账号
  const createOrgAdmin = async (username, password, orgId) => {
    setLoading(true);
    try {
      // 创建用户
      const res = await auth.registerWithUsernameAndPassword(username, password);
      // 给用户绑定角色和机构
      await db.collection('UserRole').add({
        userId: res.uid,
        role: 'org_admin',
        orgId: orgId
      });
      alert('机构管理员账号创建成功');
    } catch (error) {
      alert('创建失败：' + error.message);
    } finally {
      setLoading(false);
    }
  };

  // ========== 机构管理员：仅加载本机构数据 ==========
  // 机构管理员加载本机构老人数据
  const loadOrgElderlyList = async (orgId) => {
    const { data } = await db.collection('Elderly').where({
      orgId: orgId,
      isActive: true
    }).get();
    setElderlyList(data);
  };

  // 机构管理员新增本机构老人
  const addElderly = async (elderlyInfo) => {
    setLoading(true);
    try {
      // 提取人脸特征值
      const faceFeature = await extractFaceFeature(videoRef.current);
      // 仅能添加本机构的老人
      await db.collection('Elderly').add({
        orgId: currentUserRole.orgId,
        ...elderlyInfo,
        idCard: app.utils.encrypt(elderlyInfo.idCard), // 身份证加密存储
        faceEncoding: Array.from(faceFeature),
        isActive: true
      });
      alert('老人信息录入+人脸采集成功');
      closeCamera();
      loadOrgElderlyList(currentUserRole.orgId);
      setCurrentPage('elderly-list');
    } catch (error) {
      alert('录入失败：' + error.message);
    } finally {
      setLoading(false);
    }
  };

  // ========== 核心刷脸签到功能（仅能签本机构老人） ==========
  const handleCheckIn = async (elderlyId, targetFeature) => {
    setLoading(true);
    try {
      // 人脸比对
      const { isMatch, similarity } = await compareFace(videoRef.current, new Float32Array(targetFeature));
      if (!isMatch) throw new Error(`人脸比对失败，非本人操作，相似度：${similarity.toFixed(2)}`);
      // 获取定位
      let location = null;
      try {
        const position = await new Promise((resolve, reject) => {
          navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 5000 });
        });
        location = new db.GeoPoint(position.coords.latitude, position.coords.longitude);
      } catch (e) {
        console.log('定位获取失败', e);
      }
      // 仅能添加本机构的签到记录
      await db.collection('CheckInRecord').add({
        elderlyId: elderlyId,
        orgId: currentUserRole.orgId,
        checkInTime: db.serverDate(),
        location: location,
        verifyResult: true
      });
      alert('刷脸签到成功！');
      closeCamera();
      // 刷新记录
      if (currentUserRole.role === 'super_admin') {
        loadAllCheckInRecord();
      } else {
        loadOrgCheckInRecord(currentUserRole.orgId);
      }
    } catch (error) {
      alert('签到失败：' + error.message);
    } finally {
      setLoading(false);
    }
  };

  // ========== 签到记录查询（严格权限过滤） ==========
  // 超级管理员加载全量签到记录
  const loadAllCheckInRecord = async () => {
    const { data } = await db.collection('CheckInRecord')
      .orderBy('checkInTime', 'desc')
      .limit(1000)
      .get();
    // 关联机构和老人信息
    const orgMap = {};
    const elderlyMap = {};
    // 获取所有机构
    const orgRes = await db.collection('Organization').get();
    orgRes.data.forEach(org => { orgMap[org._id] = org.orgName; });
    // 获取所有老人
    const elderlyRes = await db.collection('Elderly').get();
    elderlyRes.data.forEach(elderly => { elderlyMap[elderly._id] = elderly.name; });
    // 格式化数据
    const formattedData = data.map(item => ({
      id: item._id,
      orgName: orgMap[item.orgId] || '',
      elderlyName: elderlyMap[item.elderlyId] || '',
      checkInTime: item.checkInTime,
      verifyResult: item.verifyResult,
      location: item.location,
      ...item
    }));
    setCheckInRecord(formattedData);
  };

  // 机构管理员仅加载本机构签到记录
  const loadOrgCheckInRecord = async (orgId) => {
    const { data } = await db.collection('CheckInRecord')
      .where({ orgId: orgId })
      .orderBy('checkInTime', 'desc')
      .limit(1000)
      .get();
    // 关联老人信息
    const elderlyMap = {};
    const elderlyRes = await db.collection('Elderly').where({ orgId: orgId }).get();
    elderlyRes.data.forEach(elderly => { elderlyMap[elderly._id] = elderly.name; });
    // 格式化数据
    const formattedData = data.map(item => ({
      id: item._id,
      elderlyName: elderlyMap[item.elderlyId] || '',
      checkInTime: item.checkInTime,
      verifyResult: item.verifyResult,
      location: item.location,
      ...item
    }));
    setCheckInRecord(formattedData);
  };

  // Excel导出功能
  const exportExcel = (data, fileName) => {
    const worksheet = XLSX.utils.json_to_sheet(data.map(item => ({
      '机构名称': item.orgName || '',
      '老人姓名': item.elderlyName,
      '签到时间': new Date(item.checkInTime).toLocaleString(),
      '核验结果': item.verifyResult ? '通过' : '不通过',
      '签到地点': item.location ? `${item.location.latitude.toFixed(4)},${item.location.longitude.toFixed(4)}` : '无'
    })));
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, '签到记录');
    XLSX.writeFile(workbook, `${fileName}.xlsx`);
  };

  // ========== 页面组件 ==========
  // 登录页
  const LoginPage = () => {
    const [username, setUsername] = useState('');
    const [password, setPassword] = useState('');
    return (
      <div style={{ maxWidth: '400px', margin: '100px auto', padding: '20px', border: '1px solid #eee', borderRadius: '8px' }}>
        <h2 style={{ textAlign: 'center' }}>养老服务人脸签到监管系统</h2>
        <div style={{ margin: '15px 0' }}>
          <label>账号：</label>
          <input 
            type="text" 
            value={username} 
            onChange={(e) => setUsername(e.target.value)} 
            style={{ width: '100%', padding: '10px', marginTop: '5px', boxSizing: 'border-box', border: '1px solid #ccc', borderRadius: '4px' }}
          />
        </div>
        <div style={{ margin: '15px 0' }}>
          <label>密码：</label>
          <input 
            type="password" 
            value={password} 
            onChange={(e) => setPassword(e.target.value)} 
            style={{ width: '100%', padding: '10px', marginTop: '5px', boxSizing: 'border-box', border: '1px solid #ccc', borderRadius: '4px' }}
          />
        </div>
        <button 
          onClick={() => handleLogin(username, password)} 
          disabled={loading}
          style={{ width: '100%', padding: '12px', background: '#1677ff', color: '#fff', border: 'none', borderRadius: '4px', fontSize: '16px', cursor: 'pointer' }}
        >
          {loading ? '登录中...' : '登录'}
        </button>
      </div>
    );
  };

  // 超级管理员数据看板
  const DashboardPage = () => {
    const [newOrgInfo, setNewOrgInfo] = useState({ orgName: '', orgCode: '', contactName: '', contactPhone: '' });
    const [newAdminInfo, setNewAdminInfo] = useState({ username: '', password: '', orgId: '' });
    return (
      <div>
        <div style={{ display: 'flex', gap: '10px', margin: '20px 0', flexWrap: 'wrap' }}>
          <button onClick={() => setCurrentPage('dashboard')} style={{ padding: '10px 20px', background: '#1677ff', color: '#fff', border: 'none', borderRadius: '4px' }}>数据看板</button>
          <button onClick={() => setCurrentPage('org-manage')} style={{ padding: '10px 20px', border: '1px solid #ccc', borderRadius: '4px' }}>机构管理</button>
          <button onClick={() => setCurrentPage('record-list')} style={{ padding: '10px 20px', border: '1px solid #ccc', borderRadius: '4px' }}>签到记录</button>
          <button onClick={handleLogout} style={{ padding: '10px 20px', border: '1px solid #ff4d4f', color: '#ff4d4f', borderRadius: '4px', marginLeft: 'auto' }}>退出登录</button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '20px', margin: '20px 0' }}>
          <div style={{ padding: '20px', border: '1px solid #eee', borderRadius: '8px' }}>
            <h3>入驻机构总数</h3>
            <h2>{orgList.length}</h2>
          </div>
          <div style={{ padding: '20px', border: '1px solid #eee', borderRadius: '8px' }}>
            <h3>在院老人总数</h3>
            <h2>{elderlyList.length}</h2>
          </div>
          <div style={{ padding: '20px', border: '1px solid #eee', borderRadius: '8px' }}>
            <h3>今日签到总数</h3>
            <h2>{checkInRecord.filter(item => new Date(item.checkInTime).toDateString() === new Date().toDateString()).length}</h2>
          </div>
          <div style={{ padding: '20px', border: '1px solid #eee', borderRadius: '8px' }}>
            <h3>签到异常总数</h3>
            <h2>{checkInRecord.filter(item => !item.verifyResult).length}</h2>
          </div>
        </div>

        {currentPage === 'org-manage' && (
          <div>
            <h3>新增机构</h3>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '15px', margin: '15px 0' }}>
              <input placeholder="机构名称" value={newOrgInfo.orgName} onChange={(e) => setNewOrgInfo({...newOrgInfo, orgName: e.target.value})} style={{ padding: '8px', border: '1px solid #ccc', borderRadius: '4px' }} />
              <input placeholder="统一社会信用代码" value={newOrgInfo.orgCode} onChange={(e) => setNewOrgInfo({...newOrgInfo, orgCode: e.target.value})} style={{ padding: '8px', border: '1px solid #ccc', borderRadius: '4px' }} />
              <input placeholder="联系人姓名" value={newOrgInfo.contactName} onChange={(e) => setNewOrgInfo({...newOrgInfo, contactName: e.target.value})} style={{ padding: '8px', border: '1px solid #ccc', borderRadius: '4px' }} />
              <input placeholder="联系人电话" value={newOrgInfo.contactPhone} onChange={(e) => setNewOrgInfo({...newOrgInfo, contactPhone: e.target.value})} style={{ padding: '8px', border: '1px solid #ccc', borderRadius: '4px' }} />
            </div>
            <button onClick={() => addOrg(newOrgInfo)} disabled={loading} style={{ padding: '10px 20px', background: '#52c41a', color: '#fff', border: 'none', borderRadius: '4px', marginBottom: '20px' }}>
              {loading ? '添加中...' : '新增机构'}
            </button>

            <h3>机构列表</h3>
            <table style={{ width: '100%', borderCollapse: 'collapse' }} border="1">
              <thead>
                <tr>
                  <th>机构名称</th>
                  <th>统一社会信用代码</th>
                  <th>联系人</th>
                  <th>联系电话</th>
                  <th>审核状态</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {orgList.map(org => (
                  <tr key={org._id}>
                    <td>{org.orgName}</td>
                    <td>{org.orgCode}</td>
                    <td>{org.contactName}</td>
                    <td>{org.contactPhone}</td>
                    <td>{org.status ? '已审核' : '待审核'}</td>
                    <td>
                      {!org.status && <button onClick={() => approveOrg(org._id)} style={{ marginRight: '10px', padding: '5px 10px', background: '#1677ff', color: '#fff', border: 'none', borderRadius: '4px' }}>审核通过</button>}
                      <button onClick={() => setNewAdminInfo({...newAdminInfo, orgId: org._id})} style={{ padding: '5px 10px', border: '1px solid #1677ff', color: '#1677ff', borderRadius: '4px' }}>创建管理员账号</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {newAdminInfo.orgId && (
              <div style={{ marginTop: '20px', padding: '20px', border: '1px solid #eee', borderRadius: '8px' }}>
                <h4>创建【{orgList.find(item => item._id === newAdminInfo.orgId)?.orgName}】的管理员账号</h4>
                <div style={{ display: 'flex', gap: '15px', margin: '15px 0' }}>
                  <input placeholder="管理员账号" value={newAdminInfo.username} onChange={(e) => setNewAdminInfo({...newAdminInfo, username: e.target.value})} style={{ padding: '8px', border: '1px solid #ccc', borderRadius: '4px' }} />
                  <input type="password" placeholder="管理员密码" value={newAdminInfo.password} onChange={(e) => setNewAdminInfo({...newAdminInfo, password: e.target.value})} style={{ padding: '8px', border: '1px solid #ccc', borderRadius: '4px' }} />
                </div>
                <button onClick={() => createOrgAdmin(newAdminInfo.username, newAdminInfo.password, newAdminInfo.orgId)} disabled={loading} style={{ padding: '8px 16px', background: '#52c41a', color: '#fff', border: 'none', borderRadius: '4px' }}>
                  {loading ? '创建中...' : '确认创建'}
                </button>
              </div>
            )}
          </div>
        )}

        {currentPage === 'record-list' && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '20px 0' }}>
              <h3>全辖区签到记录</h3>
              <button onClick={() => exportExcel(checkInRecord, '全辖区签到记录')} style={{ padding: '10px 20px', background: '#1677ff', color: '#fff', border: 'none', borderRadius: '4px' }}>导出Excel</button>
            </div>
            <table style={{ width: '100%', borderCollapse: 'collapse' }} border="1">
              <thead>
                <tr>
                  <th>机构名称</th>
                  <th>老人姓名</th>
                  <th>签到时间</th>
                  <th>核验结果</th>
                  <th>签到地点</th>
                </tr>
              </thead>
              <tbody>
                {checkInRecord.map(record => (
                  <tr key={record.id}>
                    <td>{record.orgName}</td>
                    <td>{record.elderlyName}</td>
                    <td>{new Date(record.checkInTime).toLocaleString()}</td>
                    <td>{record.verifyResult ? '通过' : '不通过'}</td>
                    <td>{record.location ? `${record.location.latitude.toFixed(4)},${record.location.longitude.toFixed(4)}` : '无'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    );
  };

  // 机构管理员页面
  const OrgPage = () => {
    const [newElderlyInfo, setNewElderlyInfo] = useState({ name: '', idCard: '', guardianName: '', guardianPhone: '' });
    const [selectedElderly, setSelectedElderly] = useState(null);
    return (
      <div>
        <div style={{ display: 'flex', gap: '10px', margin: '20px 0', flexWrap: 'wrap' }}>
          <button onClick={() => setCurrentPage('elderly-list')} style={{ padding: '10px 20px', background: '#1677ff', color: '#fff', border: 'none', borderRadius: '4px' }}>老人管理</button>
          <button onClick={() => setCurrentPage('record-list')} style={{ padding: '10px 20px', border: '1px solid #ccc', borderRadius: '4px' }}>签到记录</button>
          <button onClick={handleLogout} style={{ padding: '10px 20px', border: '1px solid #ff4d4f', color: '#ff4d4f', borderRadius: '4px', marginLeft: 'auto' }}>退出登录</button>
        </div>

        {currentPage === 'elderly-list' && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '20px 0' }}>
              <h3>在院老人列表</h3>
              <button onClick={() => { setCurrentPage('add-elderly'); openCamera(); }} style={{ padding: '10px 20px', background: '#52c41a', color: '#fff', border: 'none', borderRadius: '4px' }}>新增老人+人脸采集</button>
            </div>

            <table style={{ width: '100%', borderCollapse: 'collapse' }} border="1">
              <thead>
                <tr>
                  <th>老人姓名</th>
                  <th>身份证号</th>
                  <th>监护人姓名</th>
                  <th>监护人电话</th>
                  <th>在院状态</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {elderlyList.map(elderly => (
                  <tr key={elderly._id}>
                    <td>{elderly.name}</td>
                    <td>{elderly.idCard ? '已加密存储' : ''}</td>
                    <td>{elderly.guardianName}</td>
                    <td>{elderly.guardianPhone}</td>
                    <td>{elderly.isActive ? '在院' : '退院'}</td>
                    <td>
                      <button onClick={() => { setSelectedElderly(elderly); setCurrentPage('check-in'); openCamera(); }} style={{ marginRight: '10px', padding: '5px 10px', background: '#1677ff', color: '#fff', border: 'none', borderRadius: '4px' }}>刷脸签到</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {currentPage === 'add-elderly' && (
          <div>
            <h3>老人信息录入+人脸采集</h3>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '20px', margin: '20px 0' }}>
              <div>
                <div style={{ margin: '15px 0' }}>
                  <label>老人姓名：</label>
                  <input 
                    type="text" 
                    value={newElderlyInfo.name} 
                    onChange={(e) => setNewElderlyInfo({...newElderlyInfo, name: e.target.value})} 
                    style={{ width: '100%', padding: '10px', marginTop: '5px', boxSizing: 'border-box' }}
                  />
                </div>
                <div style={{ margin: '15px 0' }}>
                  <label>身份证号：</label>
                  <input 
                    type="text" 
                    value={newElderlyInfo.idCard} 
                    onChange={(e) => setNewElderlyInfo({...newElderlyInfo, idCard: e.target.value})} 
                    style={{ width: '100%', padding: '10px', marginTop: '5px', boxSizing: 'border-box' }}
                  />
                </div>
                <div style={{ margin: '15px 0' }}>
                  <label>监护人姓名：</label>
                  <input 
                    type="text" 
                    value={newElderlyInfo.guardianName} 
                    onChange={(e) => setNewElderlyInfo({...newElderlyInfo, guardianName: e.target.value})} 
                    style={{ width: '100%', padding: '10px', marginTop: '5px', boxSizing: 'border-box' }}
                  />
                </div>
                <div style={{ margin: '15px 0' }}>
                  <label>监护人电话：</label>
                  <input 
                    type="text" 
                    value={newElderlyInfo.guardianPhone} 
                    onChange={(e) => setNewElderlyInfo({...newElderlyInfo, guardianPhone: e.target.value})} 
                    style={{ width: '100%', padding: '10px', marginTop: '5px', boxSizing: 'border-box' }}
                  />
                </div>
                <button 
                  onClick={() => addElderly(newElderlyInfo)} 
                  disabled={loading}
                  style={{ width: '100%', padding: '12px', background: '#52c41a', color: '#fff', border: 'none', borderRadius: '4px', fontSize: '16px' }}
                >
                  {loading ? '录入中...' : '确认录入并采集人脸'}
                </button>
                <button 
                  onClick={() => { closeCamera(); setCurrentPage('elderly-list'); }} 
                  style={{ width: '100%', padding: '12px', marginTop: '10px', border: '1px solid #ccc', borderRadius: '4px' }}
                >
                  取消
                </button>
              </div>
              <div style={{ textAlign: 'center' }}>
                <p>请正对摄像头，保持人脸在画面中</p>
                <video 
                  ref={videoRef} 
                  width="100%" 
                  autoPlay 
                  playsInline
                  style={{ border: '2px solid #ccc', borderRadius: '8px' }}
                />
              </div>
            </div>
          </div>
        )}

        {currentPage === 'check-in' && selectedElderly && (
          <div style={{ textAlign: 'center' }}>
            <h3>正在为【{selectedElderly.name}】进行刷脸签到</h3>
            <p>请正对摄像头，保持人脸在画面中</p>
            <video 
              ref={videoRef} 
              width="600" 
              autoPlay 
              playsInline
              style={{ border: '2px solid #ccc', borderRadius: '8px', margin: '20px 0' }}
            />
            <div style={{ display: 'flex', gap: '20px', justifyContent: 'center' }}>
              <button 
                onClick={() => handleCheckIn(selectedElderly._id, selectedElderly.faceEncoding)} 
                disabled={loading}
                style={{ padding: '12px 30px', background: '#1677ff', color: '#fff', border: 'none', borderRadius: '4px', fontSize: '16px' }}
              >
                {loading ? '核验中...' : '确认签到'}
              </button>
              <button 
                onClick={() => { closeCamera(); setCurrentPage('elderly-list'); setSelectedElderly(null); }} 
                style={{ padding: '12px 30px', border: '1px solid #ccc', borderRadius: '4px', fontSize: '16px' }}
              >
                取消
              </button>
            </div>
          </div>
        )}

        {currentPage === 'record-list' && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '20px 0' }}>
              <h3>本机构签到记录</h3>
              <button onClick={() => exportExcel(checkInRecord, '本机构签到记录')} style={{ padding: '10px 20px', background: '#1677ff', color: '#fff', border: 'none', borderRadius: '4px' }}>导出Excel</button>
            </div>
            <table style={{ width: '100%', borderCollapse: 'collapse' }} border="1">
              <thead>
                <tr>
                  <th>老人姓名</th>
                  <th>签到时间</th>
                  <th>核验结果</th>
                  <th>签到地点</th>
                </tr>
              </thead>
              <tbody>
                {checkInRecord.map(record => (
                  <tr key={record.id}>
                    <td>{record.elderlyName}</td>
                    <td>{new Date(record.checkInTime).toLocaleString()}</td>
                    <td>{record.verifyResult ? '通过' : '不通过'}</td>
                    <td>{record.location ? `${record.location.latitude.toFixed(4)},${record.location.longitude.toFixed(4)}` : '无'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    );
  };

  // 主渲染逻辑
  if (!currentUser) return <LoginPage />;
  return (
    <div style={{ minHeight: '100vh', background: '#f5f5f5' }}>
      <header style={{ padding: '15px 30px', background: '#fff', boxShadow: '0 2px 8px rgba(0,0,0,0.1)' }}>
        <h2 style={{ margin: 0 }}>养老服务人脸签到监管系统</h2>
        <p style={{ margin: '5px 0 0 0', color: '#666' }}>
          当前用户：{currentUser.username}（{currentUserRole?.role === 'super_admin' ? '民政局超级管理员' : '养老机构管理员'}）
        </p>
      </header>
      <main style={{ padding: '0 30px 30px 30px' }}>
        {currentUserRole?.role === 'super_admin' ? <DashboardPage /> : <OrgPage />}
      </main>
    </div>
  );
}