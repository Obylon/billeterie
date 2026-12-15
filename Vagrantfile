Vagrant.configure("2") do |config|
    config.vm.box = "bento/debian-13"
    nodes = [
        { name: "master1", ip: "192.168.253.11" },
        { name: "worker1", ip: "192.168.253.12" },
        { name: "worker2", ip: "192.168.253.13" }
    ]

    nodes.each do |node|
        config.vm.define node[:name] do |node_config|
            node_config.vm.hostname = node[:name]

            node_config.vm.provider "vmware_desktop" do |v|
                v.memory = 4096  # 2 Go par worker ne suffisent plus avec Knative
                v.cpus = 2
            end

            node_config.vm.provision "shell", inline: <<-SHELL
                IFACE=$(ip -o link show | awk -F': ' '$2 ~ /^e(th|ns|np)/ && $2 !~ /lo/ {print $2; exit}')
                ip addr add #{node[:ip]}/24 dev $IFACE 2>/dev/null || true

                cat > /etc/systemd/system/static-alias.service <<EOF
[Unit]
Description=Assign static IP alias
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
ExecStart=/usr/sbin/ip addr add #{node[:ip]}/24 dev $IFACE
RemainAfterExit=yes

[Install]
WantedBy=multi-user.target
EOF
                systemctl daemon-reload
                systemctl enable static-alias.service
            SHELL
        end
    end
end